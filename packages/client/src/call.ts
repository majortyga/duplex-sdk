import {
  ConnectionQuality,
  ConnectionState,
  DefaultReconnectPolicy,
  DisconnectReason,
  LocalAudioTrack,
  LocalVideoTrack,
  Room,
  RoomEvent,
  Track,
  type LocalParticipant,
  type Participant,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type TrackPublication,
} from 'livekit-client'
import { DuplexCallError, toCallError } from './errors.js'
import { connectionInfoFromStats, type ConnectionInfo } from './stats.js'
import {
  DiagnosticsCollector,
  mergeCallStats,
  type CallDiagnostics,
  type CallMediaDiagnostics,
  type ConnectionHealth,
  type HealthThresholds,
} from './diagnostics.js'
import {
  DEFAULT_QUALITY_PROFILE,
  MIN_AUDIO_KBPS,
  QUALITY_PROFILES,
  clampAudioKbps,
  type MediaQualityProfile,
} from './quality.js'
import { canRejoin, joinIdentity, waitForRetry } from './call-continuity.js'
import type { CallConnectionStatus, CallRecoveryOptions } from './call-continuity.js'
import { CallMediaMonitor } from './call-media-diagnostics.js'

export type { ConnectionInfo } from './stats.js'

/**
 * A Duplex call, on the web and on React Native.
 *
 * The surface is a handful of verbs - join, camera, microphone, leave - plus a
 * list of people and their tracks. Everything a real-time transport normally
 * makes you configure (adaptive quality, layer selection, relay fallback,
 * reconnection, remote audio playback) is decided here, because there is one
 * right answer for a call product and making each customer rediscover it is
 * not a feature.
 *
 * ### React Native
 *
 * Use `@duplex-sdk/react-native` in native applications. It provides native setup,
 * audio session management, and track rendering on top of this call engine.
 */

export type ConnectionQualityLevel = 'excellent' | 'good' | 'poor' | 'lost' | 'unknown'

export interface PeerTrack {
  kind: 'audio' | 'video'
  /** Attach to a `<video>` or `<audio>` element (web). */
  attach(element: HTMLMediaElement): void
  detach(element?: HTMLMediaElement): void
  /**
   * The underlying W3C track. The portable escape hatch: on React Native,
   * wrap it in a `MediaStream` for `RTCView`; anywhere, feed it to your own
   * processing.
   */
  readonly mediaStreamTrack: MediaStreamTrack
}

export interface Peer {
  /** The identity you passed to `POST /v1/tokens`. */
  identity: string
  name: string | null
  /** Application metadata supplied for this participant. */
  metadata?: string | null
  isLocal: boolean
  speaking: boolean
  /** The media network's view of this person's link. */
  connectionQuality: ConnectionQualityLevel
  /** Null while the camera is off. */
  camera: PeerTrack | null
  /** Null while muted. */
  microphone: PeerTrack | null
  screenShare?: PeerTrack | null
}

/** Options for `setScreenShare(true, options)`. */
export interface ScreenShareOptions {
  /**
   * Also share the sound of the tab or screen. Only some browsers and only some
   * sources (usually a browser tab) can provide it. Default false.
   */
  audio?: boolean
  /**
   * What the picture is mostly of, so the encoder can favour it: `text` and
   * `detail` keep slides and code sharp, `motion` favours smooth video.
   * Default `detail`.
   */
  contentHint?: 'detail' | 'text' | 'motion'
}

/** Whether this runtime can capture a screen. False on most phones' browsers and in non-secure pages. */
function canCaptureScreen(): boolean {
  if (typeof navigator === 'undefined') return false
  // React Native has no `mediaDevices.getDisplayMedia` to probe: capture is
  // provided natively (Android foreground service, iOS broadcast extension), and
  // the platform reports a clear error if the app has not set that up.
  if (navigator.product === 'ReactNative') return true
  // Undefined outside a secure context, whatever the DOM types say.
  const devices: MediaDevices | undefined = navigator.mediaDevices
  return typeof devices?.getDisplayMedia === 'function'
}

/** The person closed the picker or refused the prompt. Not a failure worth reporting. */
function wasDismissed(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('name' in error)) return false
  return error.name === 'NotAllowedError' || error.name === 'AbortError'
}

export type CallState = 'connecting' | 'connected' | 'reconnecting' | 'left'

/** Why the call ended, once `state` is `left`. */
export type LeftReason =
  'you_left' | 'removed' | 'room_ended' | 'duplicate_identity' | 'connection_lost'

export interface CallMessage {
  /** The sender's identity, or null when the server sent it. */
  from: string | null
  topic: string | null
  payload: Uint8Array
  /** The payload decoded as UTF-8. */
  text(): string
}

export interface CallEvents {
  /** The roster changed: someone joined, left, muted, spoke, or turned a camera on. */
  peers(peers: Peer[]): void
  state(state: CallState): void
  connection?(status: CallConnectionStatus): void
  error(error: DuplexCallError): void
  /**
   * Whether remote audio is allowed to play. Browsers block autoplay until the
   * person interacts with the page; when this reports false, show a button
   * that calls `call.startAudio()`.
   */
  audio(canPlay: boolean): void
  /** A data message from another participant. */
  message(message: CallMessage): void
  /**
   * The measured health of this device's link changed. Driven by real stats,
   * sampled on an interval - not by the transport's own coarse signal.
   */
  health(health: ConnectionHealth): void
  diagnostics(diagnostics: CallDiagnostics): void
  /**
   * Video was suspended to protect audio, or restored afterwards. Show the
   * person something: a camera that switches itself off without explanation
   * reads as a bug in your application.
   */
  videoSuspended(suspended: boolean): void
  /**
   * The microphone was dropped to the lowest bitrate (16 kbps) because the link
   * is struggling, or restored to its normal one afterwards. Worth a small
   * "low-data mode" indicator; the call itself carries on unchanged.
   */
  audioEconomy(on: boolean): void
}

/** How long audio has to be in trouble before video gives way. */
export interface AudioFirstOptions {
  /**
   * Suspend video after sustained poor network health, audible-media
   * impairment, or estimated upstream bandwidth below 150 kbps.
   * Default 8000ms - long enough that a passing blip does not kill the camera.
   */
  suspendAfterMs?: number
  /**
   * Restore it after measured audio and network health recover. A low or
   * stale bandwidth estimate doubles the time before a restoration attempt. Default
   * 20000ms, deliberately much longer than the suspend delay: the asymmetry is
   * what stops a marginal link flipping the camera on and off every few
   * seconds, which is more disruptive than leaving it off.
   */
  restoreAfterMs?: number
}

/** Timing for dropping the microphone to its floor bitrate on a weak link. */
const AUDIO_ECONOMY_AFTER_MS = 4_000
const AUDIO_ECONOMY_RESTORE_MS = 15_000

/** Counters for the whole session, for a diagnostics panel or a bug report. */
export interface CallSessionStats {
  /** Milliseconds from `joinCall` to connected. */
  connectMs: number | null
  /** How many times the transport has had to reconnect. */
  reconnects: number
  /** Total time spent reconnecting, in milliseconds. */
  reconnectingMs: number
  /** Duration of the most recent reconnection, in milliseconds. */
  lastReconnectMs: number | null
  /**
   * Times media stopped and came back without the call ending. Counted from
   * reconnections, which is the only interruption observable from here.
   */
  mediaInterruptions: number
  /** Times video was suspended to protect audio. */
  videoSuspensions: number
  /** Null until the call ends. */
  endedBecause: LeftReason | null
}

export interface CallOptions {
  /** `token` from `POST /v1/tokens`. */
  token: string
  /** `url` from the same response. */
  url: string
  /** Stable logical identifier supplied by your application. */
  callId?: string
  /** Opt in to fresh-token recovery if the transport cannot reconnect. */
  recovery?: CallRecoveryOptions
  /** Publish the camera on join. Default false - ask before taking a camera. */
  camera?: boolean
  /** Publish the microphone on join. Default true. */
  microphone?: boolean
  /**
   * Remote audio playback.
   *
   * `auto` (default): the SDK plays everyone's audio for you - on the web via
   * hidden `<audio>` elements, on React Native through the native stack. You
   * never render anything to hear the call.
   *
   * `manual`: nothing plays until you `attach` each `peer.microphone` yourself.
   */
  audio?: 'auto' | 'manual'
  /**
   * How much bandwidth this call is allowed to use.
   *
   * `auto` (default) caps high and lets WebRTC's own congestion control pick
   * a level; the others set a fixed ceiling. See `listQualityProfiles()` for
   * what each one costs. A profile is a ceiling, never a floor - quality
   * always falls below it on a bad link, by design.
   */
  quality?: MediaQualityProfile
  /**
   * Opus bitrate for the microphone, in kbps, between 16 and 128. Defaults to
   * what the quality profile uses (16 on `audio-saver`, 24 on `low` and
   * `balanced`). Set 16 or 24 for users on poor mobile networks; speech is clear
   * at both. It is a ceiling: `audioEconomy` can still go lower than it, but
   * never below 16.
   */
  audioBitrateKbps?: number
  /**
   * Drop the microphone to 16 kbps while the link is struggling, and back up
   * once it has been good for a while. On by default: an audible but slightly
   * thinner voice beats a clear one that stutters. Turn it off to hold
   * `audioBitrateKbps` fixed.
   */
  audioEconomy?: boolean
  /**
   * Receive other people's video. Defaults to the quality profile's setting
   * (false for `audio-saver`, true otherwise). False makes this an audio-only
   * client that never downloads video at all - the right choice for voice
   * products on metered mobile data.
   */
  receiveVideo?: boolean
  /**
   * Suspend video when audio is suffering, and restore it when the link
   * recovers. On by default, because a call that keeps working without video
   * is better than one where nobody can be understood.
   *
   * `false` turns it off entirely and leaves congestion wholly to the
   * transport, which will still drop video layers - it just will not stop
   * sending video altogether.
   */
  audioFirst?: boolean | AudioFirstOptions
  /** Override where each health grade begins. See `DEFAULT_HEALTH_THRESHOLDS`. */
  healthThresholds?: HealthThresholds
  /**
   * How often to sample stats, in milliseconds. Default 2000. Sampling costs
   * a `getStats()` call per track; below about 1000ms the measurement starts
   * to show up in what it measures.
   */
  diagnosticsIntervalMs?: number
  /**
   * Send all media through the TURN relay, never peer-to-SFU directly.
   *
   * Slower and costlier, so off by default. Turn it on to verify TURN works,
   * or for networks that let nothing else through.
   */
  forceRelay?: boolean
  /** Microphone processing. All on by default, which is right for speech. */
  audioProcessing?: {
    echoCancellation?: boolean
    noiseSuppression?: boolean
    autoGainControl?: boolean
  }
}

export interface SendMessageOptions {
  /** Default true. Unreliable is for high-rate, droppable data like cursors. */
  reliable?: boolean
  topic?: string
  /** Identities to deliver to. Omit for everyone. */
  to?: string[]
}

export type DeviceKind = 'audioinput' | 'videoinput' | 'audiooutput'

export interface CallDevice {
  deviceId: string
  label: string
  kind: DeviceKind
}

/**
 * One wrapper per underlying track, forever.
 *
 * The roster is rebuilt on every room event, and active-speaker changes alone
 * fire several times a second. If each rebuild minted a fresh `PeerTrack`, any
 * consumer keying on it - `useEffect(…, [peer.camera])` is the obvious one -
 * would detach and reattach the media element at that rate, which stutters the
 * video and clicks the audio. A WeakMap because the entry should disappear
 * when the track does.
 */
const trackWrappers = new WeakMap<object, PeerTrack>()
const trackReferences = new WeakMap<
  PeerTrack,
  { participant: Participant; publication: TrackPublication; source: Track.Source }
>()

/** @internal Used by the native renderer to observe track visibility and restarts. */
export function getMediaTrackReference(track: PeerTrack) {
  return trackReferences.get(track)
}

function toPeerTrack(participant: Participant, source: Track.Source): PeerTrack | null {
  const publication = participant.getTrackPublication(source)
  const track = publication?.track
  if (publication === undefined || track === undefined || publication.isMuted) {
    return null
  }

  const existing = trackWrappers.get(track)
  if (existing !== undefined) {
    return existing
  }

  const wrapper: PeerTrack = {
    kind: track.kind === Track.Kind.Video ? 'video' : 'audio',
    attach: (element) => void track.attach(element),
    detach: (element) => void (element === undefined ? track.detach() : track.detach(element)),
    get mediaStreamTrack() {
      return track.mediaStreamTrack
    },
  }
  trackWrappers.set(track, wrapper)
  trackReferences.set(wrapper, { participant, publication, source })
  return wrapper
}

const QUALITY: Record<string, ConnectionQualityLevel> = {
  [ConnectionQuality.Excellent]: 'excellent',
  [ConnectionQuality.Good]: 'good',
  [ConnectionQuality.Poor]: 'poor',
  [ConnectionQuality.Lost]: 'lost',
}

function toPeer(participant: Participant, isLocal: boolean): Peer {
  return {
    identity: participant.identity,
    name: participant.name === '' ? null : (participant.name ?? null),
    metadata: participant.metadata ?? null,
    isLocal,
    speaking: participant.isSpeaking,
    connectionQuality: QUALITY[participant.connectionQuality] ?? 'unknown',
    camera: toPeerTrack(participant, Track.Source.Camera),
    microphone: toPeerTrack(participant, Track.Source.Microphone),
    screenShare: toPeerTrack(participant, Track.Source.ScreenShare),
  }
}

function leftReasonFor(reason: DisconnectReason | undefined): LeftReason {
  switch (reason) {
    case DisconnectReason.CLIENT_INITIATED:
      return 'you_left'
    case DisconnectReason.PARTICIPANT_REMOVED:
      return 'removed'
    case DisconnectReason.ROOM_DELETED:
    case DisconnectReason.ROOM_CLOSED:
      return 'room_ended'
    case DisconnectReason.DUPLICATE_IDENTITY:
      return 'duplicate_identity'
    default:
      return 'connection_lost'
  }
}

/** True on the web; false on React Native and in server-side rendering. */
function hasDom(): boolean {
  return typeof document !== 'undefined' && typeof document.createElement === 'function'
}

function hasWebRtc(): boolean {
  return typeof globalThis.RTCPeerConnection === 'function'
}

let decoder: TextDecoder | undefined
let encoder: TextEncoder | undefined

type EventHandlers = Required<CallEvents>
type Listeners = { [K in keyof EventHandlers]: Set<EventHandlers[K]> }
const activeRecoverableCalls = new Set<string>()

export class DuplexCall {
  private room: Room
  private readonly options: CallOptions
  private readonly listeners: Listeners = {
    peers: new Set(),
    state: new Set(),
    connection: new Set(),
    error: new Set(),
    audio: new Set(),
    message: new Set(),
    health: new Set(),
    diagnostics: new Set(),
    videoSuspended: new Set(),
    audioEconomy: new Set(),
  }
  /** Hidden `<audio>` elements we created for `audio: 'auto'`, by track sid. */
  private readonly audioElements = new Map<string, HTMLMediaElement>()
  private currentState: CallState = 'connecting'
  private connectionPhase: CallConnectionStatus['phase'] = 'connecting'
  private reason: LeftReason | null = null
  private facing: 'user' | 'environment' = 'user'

  private profile: MediaQualityProfile
  private receivesVideo: boolean
  private readonly videoSubscriptions = new Map<string, boolean>()
  private readonly selectedDevices = new Map<DeviceKind, string>()
  private wantedMicrophone = false
  private wantedCamera = false
  private recoveryKey: string | undefined
  private recoveryBinding: ReturnType<typeof joinIdentity> | undefined
  private outage: { controller: AbortController; timer: ReturnType<typeof setTimeout> } | undefined
  private rejoining = false
  private rejoinDisconnected = false
  private leavePromise: Promise<void> | undefined
  private readonly diagnostics: DiagnosticsCollector
  private readonly media = new CallMediaMonitor()
  private latest: CallDiagnostics | null = null
  private currentHealth: ConnectionHealth = 'good'
  private sampler: ReturnType<typeof setInterval> | null = null

  private readonly session: CallSessionStats = {
    connectMs: null,
    reconnects: 0,
    reconnectingMs: 0,
    lastReconnectMs: null,
    mediaInterruptions: 0,
    videoSuspensions: 0,
    endedBecause: null,
  }
  private joinStartedAt = 0
  private reconnectStartedAt: number | null = null

  /** When health first went bad, or first went good - whichever we are waiting on. */
  private unhealthySince: number | null = null
  private videoRecoveryMs = 0
  private lastVideoRecoverySampleAt: number | null = null
  private videoProbeBandwidthKbps: number | null = null
  private adaptiveCameraChanging = false
  /**
   * Only video *we* turned off may be turned back on. Someone who switched
   * their own camera off during a rough patch would otherwise find it
   * switching itself back on, which is a camera turning on unbidden.
   */
  private videoSuspendedByUs = false
  /** Whether the microphone is currently held at its floor bitrate by us. */
  private audioEconomyOn = false
  private audioStrainedSince: number | null = null
  private audioHealthySince: number | null = null

  /** Use `joinCall()`. The constructor is internal so options stay one shape. */
  private constructor(room: Room, options: CallOptions) {
    this.room = room
    this.options = options
    this.profile = options.quality ?? DEFAULT_QUALITY_PROFILE
    this.receivesVideo = options.receiveVideo ?? QUALITY_PROFILES[this.profile].receiveVideo
    this.diagnostics = new DiagnosticsCollector(options.healthThresholds)
  }

  private get audioFirst(): Required<AudioFirstOptions> | null {
    const setting = this.options.audioFirst ?? true
    if (setting === false) return null
    const given = setting === true ? {} : setting
    return {
      suspendAfterMs: given.suspendAfterMs ?? 8_000,
      restoreAfterMs: given.restoreAfterMs ?? 20_000,
    }
  }

  /** @internal */
  static create(options: CallOptions): DuplexCall {
    return new DuplexCall(DuplexCall.createRoom(options), options)
  }

  private static createRoom(options: CallOptions, quality?: MediaQualityProfile): Room {
    const processing = options.audioProcessing ?? {}
    const profile = QUALITY_PROFILES[quality ?? options.quality ?? DEFAULT_QUALITY_PROFILE]
    return new Room({
      // Our media servers run LiveKit v1.9.1, which only speaks the original
      // two-connection signalling path (/rtc). Newer clients try /rtc/v1 first
      // and fall back only after a /validate request that a strict
      // Content-Security-Policy can block, which ends the join instead.
      singlePeerConnection: false,
      // Send only the layers each viewer can use, and stop sending any layer
      // nobody is watching. On a metered mobile connection this is the single
      // biggest difference between a call that works and one that does not.
      adaptiveStream: true,
      dynacast: true,
      audioCaptureDefaults: {
        echoCancellation: processing.echoCancellation ?? true,
        noiseSuppression: processing.noiseSuppression ?? true,
        autoGainControl: processing.autoGainControl ?? true,
      },
      ...(profile.video === null ? {} : { videoCaptureDefaults: { resolution: profile.video } }),
      publishDefaults: {
        ...(profile.video === null ? {} : { videoEncoding: profile.video.encoding }),
        // Simulcast only when there are rungs to publish. A single-layer
        // "simulcast" costs the extra encoders and buys nothing.
        simulcast: profile.simulcastLayers.length > 0,
        ...(profile.simulcastLayers.length > 0
          ? { videoSimulcastLayers: [...profile.simulcastLayers] }
          : {}),
        audioPreset: {
          maxBitrate:
            options.audioBitrateKbps === undefined
              ? profile.audio.maxBitrate
              : clampAudioKbps(options.audioBitrateKbps) * 1000,
        },
        // Discontinuous transmission: stop sending during silence. On a voice
        // call most participants are silent most of the time, so this is the
        // cheapest bandwidth saving available and costs nothing audible.
        dtx: true,
        // Opus redundancy where negotiated. WebRTC handles its own in-band FEC.
        red: profile.redundantAudio,
        degradationPreference: profile.degradationPreference,
      },
      // Leaving a tab or killing the app should drop the person promptly
      // rather than leaving a ghost in the room until the server times out.
      disconnectOnPageLeave: true,
      ...(options.recovery === undefined
        ? {}
        : { reconnectPolicy: new DefaultReconnectPolicy([0, 300, 1_200, 2_700]) }),
    })
  }

  /** Returns an unsubscribe function. */
  on<K extends keyof EventHandlers>(event: K, listener: EventHandlers[K]): () => void {
    const set: Set<EventHandlers[K]> = this.listeners[event]
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }

  private emitPeers(): void {
    if (this.reason === null) this.media.observe(this.room)
    const peers = this.peers
    for (const listener of this.listeners.peers) listener(peers)
  }

  private emitError(error: DuplexCallError): void {
    for (const listener of this.listeners.error) listener(error)
  }

  private emitAudio(canPlay: boolean): void {
    for (const listener of this.listeners.audio) listener(canPlay)
  }

  private emitMessage(message: CallMessage): void {
    for (const listener of this.listeners.message) listener(message)
  }

  private setState(state: CallState): void {
    if (this.currentState !== state) {
      this.currentState = state
      for (const listener of this.listeners.state) listener(state)
    }
  }

  private setConnectionPhase(phase: CallConnectionStatus['phase']): void {
    if (phase === this.connectionPhase) return
    this.connectionPhase = phase
    const status = this.connectionStatus
    for (const listener of this.listeners.connection) listener(status)
  }

  get callId(): string | null {
    return this.options.callId ?? null
  }

  get connectionStatus(): CallConnectionStatus {
    const phase = this.connectionPhase
    const recoverable = this.reason === null && (phase === 'recovering' || phase === 'reconnecting')
    return {
      callId: this.callId,
      phase,
      reason: this.reason ?? (recoverable ? 'connection_lost' : null),
      recoverable,
    }
  }

  /** Everyone on the call, local participant first. */
  get peers(): Peer[] {
    const local: LocalParticipant = this.room.localParticipant
    const remote: RemoteParticipant[] = [...this.room.remoteParticipants.values()]
    return [toPeer(local, true), ...remote.map((participant) => toPeer(participant, false))]
  }

  get state(): CallState {
    return this.currentState
  }

  /** Why the call ended. Null until `state` is `left`. */
  get leftReason(): LeftReason | null {
    return this.reason
  }

  /** False until the person has interacted with the page (web autoplay policy). */
  get canPlayAudio(): boolean {
    return this.room.canPlaybackAudio
  }

  /** Unblocks remote audio. Must be called from a click or tap handler. */
  async startAudio(): Promise<void> {
    await this.room.startAudio()
  }

  get isCameraOn(): boolean {
    return this.room.localParticipant.isCameraEnabled
  }

  get isMicrophoneOn(): boolean {
    return this.room.localParticipant.isMicrophoneEnabled
  }

  private playRemoteAudio(track: RemoteTrack, publication: RemoteTrackPublication): void {
    if (
      this.options.audio === 'manual' ||
      track.kind !== Track.Kind.Audio ||
      !hasDom() ||
      this.audioElements.has(publication.trackSid)
    ) {
      // React Native plays subscribed audio natively; nothing to attach.
      return
    }
    const element = track.attach()
    element.style.display = 'none'
    element.setAttribute('data-duplex-audio', publication.trackSid)
    document.body.appendChild(element)
    this.audioElements.set(publication.trackSid, element)
  }

  private stopRemoteAudio(track: RemoteTrack, publication: RemoteTrackPublication): void {
    const element = this.audioElements.get(publication.trackSid)
    if (element === undefined) return
    track.detach(element)
    element.remove()
    this.audioElements.delete(publication.trackSid)
  }

  private releaseAudioElements(): void {
    for (const element of this.audioElements.values()) {
      element.remove()
    }
    this.audioElements.clear()
  }

  private subscribeSelectively(publication: RemoteTrackPublication, identity: string): void {
    const subscribed =
      publication.kind === Track.Kind.Audio ||
      (this.receivesVideo && (this.videoSubscriptions.get(identity) ?? true))
    if (publication.isDesired !== subscribed) publication.setSubscribed(subscribed)
  }

  /**
   * Reads one stats sample, publishes the health grade, and decides whether
   * video should give way.
   *
   * Errors are swallowed on purpose: diagnostics exist to describe a call, and
   * a failed `getStats()` must never be the thing that ends one.
   */
  private async sample(): Promise<void> {
    const room = this.room
    if (this.currentState !== 'connected') return
    let report: Iterable<unknown> | undefined
    try {
      report = await this.statsReport(true)
    } catch {
      this.unhealthySince = null
      this.resetVideoRecovery()
      return
    }
    if (room !== this.room || this.currentState !== 'connected') return
    this.media.observe(room)
    const diagnostics = this.diagnostics.collect(report)
    this.latest = diagnostics

    const health = diagnostics.health
    if (health !== this.currentHealth) {
      this.currentHealth = health
      for (const listener of this.listeners.health) listener(health)
    }
    if (this.reason === null && !this.rejoining) {
      this.setConnectionPhase(health === 'poor' || health === 'critical' ? 'degraded' : 'connected')
    }
    for (const listener of this.listeners.diagnostics) {
      listener({ ...diagnostics, media: this.mediaDiagnostics })
    }

    // Audio first, and the cheap step first: thinning the voice costs almost
    // nothing audible, switching the camera off costs a lot.
    await this.considerAudioEconomy(diagnostics)
    await this.considerSuspendingVideo(diagnostics)
  }

  /**
   * Holds the microphone at 16 kbps while the link is struggling.
   *
   * Opus at 16 kbps is still clear speech, and the bytes saved go to the
   * packets that matter on a lossy link. It uses the same notion of "struggling"
   * as the video step, but acts sooner and recovers sooner, because the change
   * is barely noticeable either way and being slow to recover would leave a
   * healthy call sounding thin.
   */
  private async considerAudioEconomy(diagnostics: CallDiagnostics): Promise<void> {
    if (this.options.audioEconomy === false || this.currentState !== 'connected') return

    const normal = this.configuredAudioBitrate()
    // Nothing to save if the configured rate is already the floor.
    if (normal <= MIN_AUDIO_KBPS * 1000) return

    const { health, availableOutgoingKbps, audioIn, audioOut } = diagnostics
    const strained =
      health === 'poor' ||
      health === 'critical' ||
      [audioIn, audioOut].some(
        ({ jitterMs, packetLossPercent }) => (jitterMs ?? 0) > 60 || (packetLossPercent ?? 0) > 2,
      ) ||
      (availableOutgoingKbps !== null && availableOutgoingKbps < 100)
    const now = Date.now()

    if (strained) {
      this.audioHealthySince = null
      this.audioStrainedSince ??= now
      if (!this.audioEconomyOn && now - this.audioStrainedSince >= AUDIO_ECONOMY_AFTER_MS) {
        if (await this.setMicrophoneBitrate(MIN_AUDIO_KBPS * 1000)) {
          this.audioEconomyOn = true
          for (const listener of this.listeners.audioEconomy) listener(true)
        }
      }
      return
    }

    this.audioStrainedSince = null
    if (!this.audioEconomyOn) return
    this.audioHealthySince ??= now
    if (now - this.audioHealthySince >= AUDIO_ECONOMY_RESTORE_MS) {
      if (await this.setMicrophoneBitrate(normal)) {
        this.audioEconomyOn = false
        this.audioHealthySince = null
        for (const listener of this.listeners.audioEconomy) listener(false)
      }
    } else {
      // A republished microphone starts over at its configured rate; keep it down.
      await this.setMicrophoneBitrate(MIN_AUDIO_KBPS * 1000)
    }
  }

  private configuredAudioBitrate(): number {
    const kbps = this.options.audioBitrateKbps
    return kbps === undefined
      ? QUALITY_PROFILES[this.profile].audio.maxBitrate
      : clampAudioKbps(kbps) * 1000
  }

  /** Sets the microphone's send ceiling in place. False when there is no sender to change. */
  private async setMicrophoneBitrate(bitsPerSecond: number): Promise<boolean> {
    const track = this.room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track
    const sender = track instanceof LocalAudioTrack ? track.sender : undefined
    if (sender === undefined) return false
    try {
      const parameters = sender.getParameters()
      const encoding = parameters.encodings?.[0]
      if (encoding === undefined) return false
      if (encoding.maxBitrate === bitsPerSecond) return true
      encoding.maxBitrate = bitsPerSecond
      await sender.setParameters(parameters)
      return true
    } catch {
      return false
    }
  }

  /**
   * Video off when audio has been in trouble for a while; back on once the
   * link has been reliably good for considerably longer.
   *
   * The transport already sheds video layers under congestion. This is for
   * the case past that: the lowest layer is still too much, and the choice is
   * between a call with no video and a call nobody can follow.
   */
  private async considerSuspendingVideo(diagnostics: CallDiagnostics): Promise<void> {
    const policy = this.audioFirst
    if (policy === null || this.currentState !== 'connected' || this.adaptiveCameraChanging) return

    const { health, availableOutgoingKbps, audioIn, audioOut, rttMs } = diagnostics
    const audio = [audioIn, audioOut]
    if (this.videoSuspendedByUs) {
      const measured =
        audio.some(
          ({ jitterMs, packetLossPercent }) => jitterMs !== null || packetLossPercent !== null,
        ) || rttMs !== null
      const impaired =
        (rttMs ?? 0) > 500 ||
        audio.some(
          ({ jitterMs, packetLossPercent }) =>
            (jitterMs ?? 0) > 120 || (packetLossPercent ?? 0) > 2,
        )
      await this.considerRestoringVideo(
        policy.restoreAfterMs,
        availableOutgoingKbps,
        measured,
        impaired,
      )
      return
    }

    if (availableOutgoingKbps !== this.videoProbeBandwidthKbps) this.videoProbeBandwidthKbps = null
    const audioImpaired = audio.some(
      ({ jitterMs, packetLossPercent }) => (jitterMs ?? 0) > 60 || (packetLossPercent ?? 0) > 2,
    )
    const bad =
      health === 'poor' ||
      health === 'critical' ||
      audioImpaired ||
      (availableOutgoingKbps !== null &&
        availableOutgoingKbps < 150 &&
        availableOutgoingKbps !== this.videoProbeBandwidthKbps)
    const now = Date.now()

    if (!bad || !this.isCameraOn) {
      this.unhealthySince = null
      return
    }
    this.unhealthySince ??= now
    if (now - this.unhealthySince < policy.suspendAfterMs) return

    this.videoSuspendedByUs = true
    this.unhealthySince = null
    this.resetVideoRecovery()
    this.adaptiveCameraChanging = true
    try {
      await this.room.localParticipant.setCameraEnabled(false)
    } catch {
      this.videoSuspendedByUs = false
      return
    } finally {
      this.adaptiveCameraChanging = false
    }
    this.session.videoSuspensions += 1
    for (const listener of this.listeners.videoSuspended) listener(true)
    this.emitPeers()
  }

  private async considerRestoringVideo(
    restoreAfterMs: number,
    bandwidthKbps: number | null,
    measured: boolean,
    impaired: boolean,
  ): Promise<void> {
    const now = Date.now()
    const elapsed = now - (this.lastVideoRecoverySampleAt ?? now)
    const maxGap = Math.max(500, this.options.diagnosticsIntervalMs ?? 2_000) * 2
    if (!measured || elapsed > maxGap) {
      this.resetVideoRecovery()
      return
    }
    this.lastVideoRecoverySampleAt = now
    this.videoRecoveryMs = Math.max(0, this.videoRecoveryMs + (impaired ? -2 * elapsed : elapsed))
    // Chromium can hold the estimate from the last video frame while audio
    // continues. Use a longer audio-only window before probing with video.
    const constrained = bandwidthKbps !== null && bandwidthKbps < 200
    const delay = constrained ? 2 * restoreAfterMs : restoreAfterMs
    if (impaired || this.videoRecoveryMs < delay) return

    this.resetVideoRecovery()
    this.adaptiveCameraChanging = true
    try {
      await this.room.localParticipant.setCameraEnabled(true, { facingMode: this.facing })
    } catch {
      return
    } finally {
      this.adaptiveCameraChanging = false
    }
    this.videoProbeBandwidthKbps = constrained ? bandwidthKbps : null
    this.videoSuspendedByUs = false
    for (const listener of this.listeners.videoSuspended) listener(false)
    this.emitPeers()
  }

  private resetVideoRecovery(): void {
    this.videoRecoveryMs = 0
    this.lastVideoRecoverySampleAt = null
  }

  private startSampling(): void {
    if (this.sampler !== null || this.currentState === 'left') return
    const every = Math.max(500, this.options.diagnosticsIntervalMs ?? 2_000)
    // Cleared by leave() and by Disconnected, which is all the targets need:
    // a browser and React Native both tear the timer down with the page or
    // the app. There is deliberately no `unref` dance for Node, which is not
    // a runtime for this SDK.
    this.sampler = setInterval(() => void this.sample(), every)
  }

  private stopSampling(): void {
    if (this.sampler !== null) {
      clearInterval(this.sampler)
      this.sampler = null
    }
  }

  private async statsReport(includeAllMedia = false): Promise<Iterable<unknown> | undefined> {
    const local = this.room.localParticipant
    const candidates = [
      local.getTrackPublication(Track.Source.Microphone)?.track,
      local.getTrackPublication(Track.Source.Camera)?.track,
      ...[...this.room.remoteParticipants.values()].flatMap((participant) =>
        [...participant.trackPublications.values()].map((publication) => publication.track),
      ),
    ]
    if (includeAllMedia) {
      const reports = await Promise.all(
        candidates.map(async (track) => track?.getRTCStatsReport().catch(() => undefined)),
      )
      return mergeCallStats(reports.filter((report) => report !== undefined))
    }
    let fallback: Iterable<unknown> | undefined
    for (const track of candidates) {
      if (track === undefined) continue
      const report = await track.getRTCStatsReport().catch(() => undefined)
      if (report === undefined) continue
      fallback ??= report
      // Prefer a report that names a selected pair. A track whose transport
      // has not finished negotiating yields a report with counters but no
      // route, and settling for that loses the route for the whole sample.
      if (connectionInfoFromStats(report).route !== 'unknown') return report
    }
    return fallback
  }

  private bindRoom(room: Room): void {
    const announce = () => this.emitPeers()

    room
      .on(RoomEvent.ParticipantConnected, announce)
      .on(RoomEvent.ParticipantDisconnected, announce)
      .on(RoomEvent.ParticipantNameChanged, announce)
      .on(RoomEvent.ParticipantMetadataChanged, announce)
      .on(RoomEvent.TrackSubscribed, (track, publication) => {
        const kind = track.kind === Track.Kind.Audio ? 'remoteAudio' : 'remoteVideo'
        this.media.startup[kind] ??= Math.max(0, Date.now() - this.joinStartedAt)
        this.playRemoteAudio(track, publication)
        announce()
      })
      .on(RoomEvent.TrackUnsubscribed, (track, publication) => {
        this.stopRemoteAudio(track, publication)
        announce()
      })
      .on(RoomEvent.TrackPublished, (publication, participant) =>
        this.subscribeSelectively(publication, participant.identity),
      )
      .on(RoomEvent.TrackMuted, (publication, participant) => {
        this.rememberMute(publication, participant, false)
        announce()
      })
      .on(RoomEvent.TrackUnmuted, (publication, participant) => {
        this.rememberMute(publication, participant, true)
        announce()
      })
      .on(RoomEvent.LocalTrackPublished, (publication) => {
        const { source } = publication
        if (source === Track.Source.Microphone || source === Track.Source.Camera) {
          this.media.startup[source] ??= Math.max(0, Date.now() - this.joinStartedAt)
        }
        announce()
      })
      .on(RoomEvent.LocalTrackUnpublished, announce)
      .on(RoomEvent.ActiveSpeakersChanged, announce)
      .on(RoomEvent.ConnectionQualityChanged, announce)
      .on(RoomEvent.AudioPlaybackStatusChanged, () => this.emitAudio(room.canPlaybackAudio))
      .on(RoomEvent.MediaDevicesError, (error: Error) => this.emitError(toCallError(error)))
      .on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
        this.emitMessage({
          from: participant?.identity ?? null,
          topic: topic ?? null,
          payload,
          text: () =>
            typeof TextDecoder === 'undefined'
              ? ''
              : (decoder ??= new TextDecoder()).decode(payload),
        })
      })
      .on(RoomEvent.ConnectionStateChanged, (connection: ConnectionState) => {
        if (this.reason !== null || this.rejoining) return
        if (
          connection === ConnectionState.Reconnecting ||
          connection === ConnectionState.SignalReconnecting
        ) {
          this.beginOutage('reconnecting')
        } else if (connection === ConnectionState.Connected) {
          this.markConnected()
        }
      })
      .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => this.onDisconnected(reason))
  }

  private rememberMute(
    publication: TrackPublication,
    participant: Participant,
    enabled: boolean,
  ): void {
    if (participant !== this.room.localParticipant || this.currentState !== 'connected') return
    if (publication.source === Track.Source.Microphone) this.wantedMicrophone = enabled
    if (publication.source === Track.Source.Camera && !this.videoSuspendedByUs) {
      this.wantedCamera = enabled
    }
  }

  private beginOutage(phase: 'reconnecting' | 'recovering'): void {
    if (this.reconnectStartedAt === null) {
      this.reconnectStartedAt = Date.now()
      this.session.reconnects += 1
      this.session.mediaInterruptions += 1
      this.diagnostics.reset()
      this.latest = null
      this.unhealthySince = null
      this.videoProbeBandwidthKbps = null
      this.resetVideoRecovery()
    }
    const policy = this.options.recovery
    if (policy !== undefined && this.outage === undefined) {
      const controller = new AbortController()
      const configured = policy.deadlineMs ?? 60_000
      const deadline = Number.isFinite(configured)
        ? Math.max(1, Math.min(configured, 600_000))
        : 60_000
      const timer = setTimeout(() => {
        this.finish('connection_lost')
        void this.leave().catch(() => undefined)
      }, deadline)
      this.outage = { controller, timer }
    }
    this.setState('reconnecting')
    if (this.reason === null) this.setConnectionPhase(phase)
  }

  private endOutage(cancel = true): void {
    const outage = this.outage
    this.outage = undefined
    if (outage !== undefined) {
      clearTimeout(outage.timer)
      if (cancel) outage.controller.abort()
    }
    if (this.reconnectStartedAt !== null) {
      const took = Math.max(0, Date.now() - this.reconnectStartedAt)
      this.session.lastReconnectMs = took
      this.session.reconnectingMs += took
      this.reconnectStartedAt = null
    }
  }

  private markConnected(): void {
    this.endOutage(false)
    this.setState('connected')
    if (this.reason === null) this.setConnectionPhase('connected')
  }

  private finish(reason: LeftReason): void {
    if (this.currentState === 'left') return
    this.reason ??= reason
    this.session.endedBecause = this.reason
    this.endOutage()
    this.stopSampling()
    this.media.stop()
    this.releaseAudioElements()
    this.latest = null
    this.currentHealth = 'disconnected'
    this.setState('left')
    this.setConnectionPhase(this.reason === 'connection_lost' ? 'disconnected' : 'ended')
    for (const listener of this.listeners.health) listener('disconnected')
  }

  private onDisconnected(reason: DisconnectReason | undefined): void {
    if (this.reason !== null || !canRejoin(reason)) {
      this.finish(this.reason ?? leftReasonFor(reason))
      void this.leave().catch(() => undefined)
      return
    }
    if (this.rejoining) {
      this.rejoinDisconnected = true
      return
    }
    if (this.options.recovery === undefined || this.session.connectMs === null) {
      this.finish(leftReasonFor(reason))
      void this.leave().catch(() => undefined)
      return
    }

    this.rejoining = true
    this.media.stop()
    this.releaseAudioElements()
    this.beginOutage('recovering')
    const signal = this.outage?.controller.signal
    if (signal !== undefined && this.reason === null) {
      // Let LiveKit finish the disconnect event before retiring its Room.
      void Promise.resolve()
        .then(() => this.rejoin(signal))
        .catch((error: unknown) => {
          if (!signal.aborted) {
            this.finish('connection_lost')
            this.emitError(toCallError(error))
            void this.leave().catch(() => undefined)
          }
        })
    }
  }

  private async rejoin(signal: AbortSignal): Promise<void> {
    const policy = this.options.recovery
    const binding = this.recoveryBinding
    if (policy === undefined || binding === undefined) return

    const configured = policy.maxAttempts ?? 3
    const attempts = Number.isFinite(configured)
      ? Math.min(5, Math.max(1, Math.floor(configured)))
      : 3
    let error: DuplexCallError | undefined
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      await waitForRetry(attempt === 1 ? 0 : 500 * 2 ** (attempt - 2), signal)
      if (signal.aborted) return

      let candidate: Room | undefined
      try {
        const token = await policy.getToken({ ...binding, callId: this.callId, attempt, signal })
        if (signal.aborted) return
        if (token === null) {
          error = undefined
          break
        }
        const refreshed = joinIdentity(token)
        if (refreshed.room !== binding.room || refreshed.identity !== binding.identity) {
          throw new DuplexCallError(
            'token_rejected',
            'The new token must rejoin the same room and identity.',
          )
        }

        this.room.removeAllListeners()
        candidate = DuplexCall.createRoom(this.options, this.profile)
        this.room = candidate
        this.rejoinDisconnected = false
        this.bindRoom(candidate)
        await this.joinRoom(candidate, token, true)
        if (signal.aborted) return
        await this.restoreMedia(candidate, signal)
        if (signal.aborted) return
        if (this.rejoinDisconnected) {
          throw new DuplexCallError('connection_failed', 'The rejoin transport disconnected.')
        }
        this.rejoining = false
        this.markConnected()
        this.announceMedia()
        return
      } catch (cause) {
        if (signal.aborted) return
        error = toCallError(cause)
        if (candidate !== undefined) {
          candidate.removeAllListeners()
          this.media.stop()
          this.releaseAudioElements()
          await candidate.disconnect().catch(() => undefined)
        }
        if (signal.aborted) return
        if (error.code !== 'connection_failed') break
      }
    }
    this.finish('connection_lost')
    if (error !== undefined) this.emitError(error)
    await this.leave().catch(() => undefined)
  }

  private async restoreMedia(room: Room, signal: AbortSignal): Promise<void> {
    for (const [kind, deviceId] of this.selectedDevices) {
      if (signal.aborted || this.rejoinDisconnected) return
      try {
        await room.switchActiveDevice(kind, deviceId)
      } catch (error) {
        if (!signal.aborted) this.emitError(toCallError(error))
      }
    }
    const participant = room.localParticipant
    let enabledMicrophone = participant.isMicrophoneEnabled
    let enabledCamera = participant.isCameraEnabled
    const wantsCamera = () => this.wantedCamera && !this.videoSuspendedByUs
    const apply = async (change: () => Promise<unknown>) => {
      try {
        await change()
      } catch (error) {
        if (!signal.aborted) this.emitError(toCallError(error))
      }
    }
    while (!signal.aborted && !this.rejoinDisconnected) {
      if (enabledMicrophone !== this.wantedMicrophone) {
        enabledMicrophone = this.wantedMicrophone
        await apply(() => participant.setMicrophoneEnabled(enabledMicrophone))
      } else if (enabledCamera !== wantsCamera()) {
        enabledCamera = wantsCamera()
        await apply(() => participant.setCameraEnabled(enabledCamera, { facingMode: this.facing }))
      } else {
        return
      }
    }
  }

  /** @internal */
  async connect(signal?: AbortSignal): Promise<void> {
    if (!hasWebRtc()) {
      throw new DuplexCallError(
        'unsupported',
        hasDom()
          ? 'This browser does not support WebRTC calls.'
          : 'WebRTC is not available. Use @duplex-sdk/react-native in a native development build.',
      )
    }
    this.bindRoom(this.room)

    const abort = () => void this.leave().catch(() => undefined)
    signal?.addEventListener('abort', abort)
    try {
      if (signal?.aborted)
        throw new DuplexCallError('connection_failed', 'Call setup was cancelled.')
      if (this.options.recovery !== undefined) {
        const binding = joinIdentity(this.options.token)
        const key = JSON.stringify([this.options.url, binding.room, binding.identity])
        if (activeRecoverableCalls.has(key)) {
          throw new DuplexCallError(
            'connection_failed',
            'This participant already has an active call here.',
          )
        }
        activeRecoverableCalls.add(key)
        this.recoveryBinding = binding
        this.recoveryKey = key
      }
      await this.connectRoom()
      if (this.reason !== null)
        throw new DuplexCallError('connection_failed', 'The call ended before setup completed.')
    } catch (error) {
      await this.leave().catch(() => undefined)
      throw toCallError(error)
    } finally {
      signal?.removeEventListener('abort', abort)
    }
  }

  private async connectRoom(): Promise<void> {
    const { options, room } = this
    this.joinStartedAt = Date.now()
    await this.joinRoom(room, options.token)
    this.session.connectMs = Date.now() - this.joinStartedAt
    if (this.reason !== null) return
    this.markConnected()

    // Ask for media permission after signaling is ready.
    if (hasDom() && globalThis.isSecureContext === false) {
      this.emitError(
        new DuplexCallError(
          'device_denied',
          'Camera and microphone need a secure page - serve over HTTPS (localhost is fine).',
        ),
      )
    } else {
      try {
        if (options.microphone !== false) await this.setMicrophone(true)
        if (options.camera === true && this.reason === null) await this.setCamera(true)
      } catch (error) {
        this.emitError(toCallError(error))
      }
    }
    this.announceMedia()
  }

  private async joinRoom(room: Room, token: string, freshAttempt = false): Promise<void> {
    await room.connect(this.options.url, token, {
      // Select subscriptions before any media flows on a replacement transport.
      autoSubscribe: this.receivesVideo && !freshAttempt,
      ...(freshAttempt ? { maxRetries: 0 } : {}),
      ...(this.options.forceRelay === true ? { rtcConfig: { iceTransportPolicy: 'relay' } } : {}),
    })
    if (this.reason !== null || (this.receivesVideo && !freshAttempt)) return
    for (const participant of room.remoteParticipants.values()) {
      for (const publication of participant.trackPublications.values()) {
        this.subscribeSelectively(publication, participant.identity)
      }
    }
  }

  private announceMedia(): void {
    if (this.reason !== null) return
    if (!this.room.canPlaybackAudio) {
      this.emitAudio(false)
    }
    this.emitPeers()
    // Only now: sampling before the tracks exist reads an empty report and
    // the first interval is wasted.
    this.startSampling()
  }

  /** The quality ceiling in force. */
  get quality(): MediaQualityProfile {
    return this.profile
  }

  /**
   * Changes the ceiling mid-call.
   *
   * Audio takes effect on the next publish; video is restarted immediately
   * when the camera is on, which shows as a brief freeze for everyone
   * watching. Moving to `audio-saver` unpublishes video and unsubscribes from
   * everyone else's.
   */
  async setQuality(profile: MediaQualityProfile): Promise<void> {
    const previouslyReceivedVideo = this.receivesVideo
    this.profile = profile
    const shape = QUALITY_PROFILES[profile]
    this.receivesVideo = this.options.receiveVideo ?? shape.receiveVideo

    if (previouslyReceivedVideo !== this.receivesVideo) {
      for (const participant of this.room.remoteParticipants.values()) {
        for (const publication of participant.trackPublications.values()) {
          this.subscribeSelectively(publication, participant.identity)
        }
      }
    }

    const camera = this.room.localParticipant.getTrackPublication(Track.Source.Camera)?.track
    if (shape.video === null) {
      this.wantedCamera = false
      if (this.isCameraOn) {
        await this.room.localParticipant.setCameraEnabled(false).catch(() => undefined)
      }
    } else if (camera instanceof LocalVideoTrack) {
      await camera
        .restartTrack({ resolution: shape.video.resolution, facingMode: this.facing })
        .catch(() => undefined)
    }
    this.emitPeers()
  }

  /** The most recent measured sample, or null before the first one. */
  get connectionHealth(): ConnectionHealth {
    return this.currentHealth
  }

  /** True while video is off because this SDK suspended it to protect audio. */
  get isVideoSuspended(): boolean {
    return this.videoSuspendedByUs
  }

  /** Session counters: connect time, reconnections, interruptions. */
  get sessionStats(): CallSessionStats {
    return { ...this.session }
  }

  get mediaDiagnostics(): CallMediaDiagnostics {
    const { reconnects, reconnectingMs, lastReconnectMs } = this.session
    return {
      startupMs: { ...this.media.startup },
      tracks: this.currentState === 'left' ? [] : this.media.tracks(this.room),
      microphoneInterruptions: this.media.microphoneInterruptions,
      lastMicrophoneInterruption: this.media.lastMicrophoneInterruption,
      reconnects,
      reconnectingMs,
      lastReconnectMs,
    }
  }

  /**
   * A full measured sample. Takes a fresh one rather than returning the last,
   * so a diagnostics panel opened mid-call is not showing a stale reading.
   */
  async getDiagnostics(): Promise<CallDiagnostics> {
    await this.sample()
    return {
      ...(this.latest ?? {
        measuredAt: Date.now(),
        route: 'unknown',
        protocol: 'unknown',
        relayProtocol: null,
        remoteCandidateType: null,
        rttMs: null,
        availableOutgoingKbps: null,
        audioIn: { kbps: null, packetLossPercent: null, jitterMs: null },
        audioOut: { kbps: null, packetLossPercent: null, jitterMs: null },
        videoIn: {
          kbps: null,
          packetLossPercent: null,
          jitterMs: null,
          width: null,
          height: null,
          fps: null,
        },
        videoOut: {
          kbps: null,
          packetLossPercent: null,
          jitterMs: null,
          width: null,
          height: null,
          fps: null,
        },
        totalInKbps: null,
        totalOutKbps: null,
        health: this.currentHealth,
      }),
      media: this.mediaDiagnostics,
    }
  }

  async setCamera(on: boolean): Promise<void> {
    if (!this.rejoining) {
      try {
        await this.room.localParticipant.setCameraEnabled(on, { facingMode: this.facing })
      } catch (error) {
        throw toCallError(error)
      }
    }
    this.wantedCamera = on
    // The person has had their say. Whatever we suspended, it is now theirs:
    // never restore a camera they switched off, never re-suspend silently
    // after they switched one on without waiting out the timer again.
    if (this.videoSuspendedByUs) {
      this.videoSuspendedByUs = false
      for (const listener of this.listeners.videoSuspended) listener(false)
    }
    this.unhealthySince = null
    this.videoProbeBandwidthKbps = null
    this.resetVideoRecovery()
    this.emitPeers()
  }

  async setMicrophone(on: boolean): Promise<void> {
    if (!this.rejoining) {
      try {
        await this.room.localParticipant.setMicrophoneEnabled(on)
      } catch (error) {
        throw toCallError(error)
      }
    }
    this.wantedMicrophone = on
    this.emitPeers()
  }

  /** Set whether to receive camera and screen-share video from one identity. */
  setParticipantVideo(identity: string, enabled: boolean): void {
    this.videoSubscriptions.set(identity, enabled)
    const participant = this.room.remoteParticipants.get(identity)
    for (const publication of participant?.videoTrackPublications.values() ?? []) {
      this.subscribeSelectively(publication, identity)
    }
    this.emitPeers()
  }

  /** True where this runtime can capture a screen. Hide the button when it is false. */
  get canShareScreen(): boolean {
    return canCaptureScreen()
  }

  /** Whether you are sharing your screen right now, including after the browser's own Stop sharing button. */
  get isScreenSharing(): boolean {
    return this.room.localParticipant.isScreenShareEnabled
  }

  /**
   * Share your screen, or stop.
   *
   * Resolves to whether you are sharing afterwards. If the person closes the
   * picker or declines the prompt that is an answer, not an error, so it
   * resolves `false` rather than rejecting. It rejects with `unsupported` where
   * the runtime cannot capture a screen, and with `device_denied` when the token
   * was minted with `screen_share: false`.
   */
  async setScreenShare(on: boolean, options: ScreenShareOptions = {}): Promise<boolean> {
    if (on && !canCaptureScreen()) {
      throw new DuplexCallError(
        'unsupported',
        'Screen sharing is not available in this browser or app.',
      )
    }
    try {
      const screen = QUALITY_PROFILES[this.profile].screenShare
      await this.room.localParticipant.setScreenShareEnabled(
        on,
        on
          ? {
              audio: options.audio ?? false,
              contentHint: options.contentHint ?? 'detail',
              // Captured no larger than it will be sent: a 1080p capture squeezed
              // into a 720p budget costs the CPU of the first and delivers the second.
              resolution: screen.resolution,
            }
          : undefined,
        on
          ? {
              screenShareEncoding: screen.encoding,
              // The profile's degradation preference is written for a face. For
              // a screen, drop frames before sharpness - text that is smeared
              // is unreadable, text that updates a little late is not.
              degradationPreference: 'maintain-resolution',
            }
          : undefined,
      )
    } catch (error) {
      if (on && wasDismissed(error)) {
        this.emitPeers()
        return this.isScreenSharing
      }
      const message = error instanceof Error ? error.message.toLowerCase() : ''
      if (on && message.includes('permission')) {
        throw new DuplexCallError(
          'device_denied',
          'This token does not allow screen sharing. Mint it with screen_share enabled.',
          error,
        )
      }
      throw toCallError(error)
    }
    this.emitPeers()
    return this.isScreenSharing
  }

  /**
   * Switch between the front and back camera - phones and tablets. A no-op
   * while the camera is off, except that the next `setCamera(true)` uses it.
   */
  async flipCamera(): Promise<void> {
    this.facing = this.facing === 'user' ? 'environment' : 'user'
    if (this.rejoining) return
    const track = this.room.localParticipant.getTrackPublication(Track.Source.Camera)?.track
    if (track instanceof LocalVideoTrack) {
      try {
        await track.restartTrack({ facingMode: this.facing })
      } catch (error) {
        throw toCallError(error)
      }
      this.emitPeers()
    }
  }

  /** Cameras, microphones or speakers. Labels are empty until permission is granted. */
  static async listDevices(kind: DeviceKind): Promise<CallDevice[]> {
    const devices = await Room.getLocalDevices(kind, false)
    return devices.map((device) => ({ deviceId: device.deviceId, label: device.label, kind }))
  }

  listDevices(kind: DeviceKind): Promise<CallDevice[]> {
    return DuplexCall.listDevices(kind)
  }

  /** Use a specific camera, microphone, or (web) speaker. */
  async switchDevice(kind: DeviceKind, deviceId: string): Promise<void> {
    try {
      if (!this.rejoining && !(await this.room.switchActiveDevice(kind, deviceId))) return
      this.selectedDevices.set(kind, deviceId)
    } catch (error) {
      throw toCallError(error)
    }
  }

  /** Send a data message to everyone, or to the identities in `to`. */
  async sendMessage(payload: string | Uint8Array, options: SendMessageOptions = {}): Promise<void> {
    let bytes: Uint8Array<ArrayBuffer>
    if (typeof payload === 'string') {
      if (typeof TextEncoder === 'undefined') {
        throw new TypeError('TextEncoder is unavailable; pass a Uint8Array instead.')
      }
      bytes = (encoder ??= new TextEncoder()).encode(payload)
    } else {
      // Copied: the transport needs a non-shared buffer, and the caller may
      // reuse theirs before the send completes.
      bytes = new Uint8Array(payload)
    }
    await this.room.localParticipant.publishData(bytes, {
      reliable: options.reliable ?? true,
      ...(options.topic === undefined ? {} : { topic: options.topic }),
      ...(options.to === undefined ? {} : { destinationIdentities: options.to }),
    })
  }

  /**
   * The network path this call is using right now - `direct`, `stun`, or
   * `relay` (TURN). Join with `forceRelay: true` and expect `relay` to
   * prove the TURN server works end to end.
   */
  async getConnectionInfo(): Promise<ConnectionInfo> {
    return connectionInfoFromStats(await this.statsReport().catch(() => undefined))
  }

  /** Safe to call more than once. */
  leave(): Promise<void> {
    this.reason ??= 'you_left'
    this.endOutage()
    return (this.leavePromise ??= Promise.resolve().then(() => this.disconnect()))
  }

  private async disconnect(): Promise<void> {
    try {
      await this.room.disconnect()
    } finally {
      this.finish(this.reason ?? 'you_left')
      if (this.recoveryKey !== undefined) activeRecoverableCalls.delete(this.recoveryKey)
      for (const set of Object.values(this.listeners)) set.clear()
      this.room.removeAllListeners()
    }
  }
}

/**
 * Join a call with a token from `POST /v1/tokens`.
 *
 * ```ts
 * const call = await joinCall({ token, url })
 *
 * call.on('peers', (peers) => {
 *   for (const peer of peers) {
 *     peer.camera?.attach(videoElementFor(peer.identity))
 *   }
 * })
 * call.on('audio', (canPlay) => {
 *   if (!canPlay) showButton('Tap to hear the call', () => call.startAudio())
 * })
 * ```
 */
export async function joinCall(options: CallOptions, signal?: AbortSignal): Promise<DuplexCall> {
  const call = DuplexCall.create(options)
  await call.connect(signal)
  return call
}
