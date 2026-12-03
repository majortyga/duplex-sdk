/**
 * What is actually happening to this call, measured rather than guessed.
 *
 * Everything here comes out of `RTCStatsReport`. Nothing is simulated, and a
 * field that the browser does not report is `null` rather than a plausible
 * number — a diagnostics panel that invents values is worse than one that
 * admits a gap, because it gets believed.
 *
 * Rates (kbps, fps, loss) need two samples to exist at all, so the collector
 * keeps the previous one and reports `null` until it has a second. The first
 * reading of a call therefore has a route and an RTT but no bitrates; that is
 * correct, not a bug.
 *
 * ### What is deliberately not here
 *
 * No access token, no TURN credential, no API key, and no candidate IP
 * addresses. The route is reported as a *type* (`relay` over `tls`), which is
 * what a support engineer needs, without putting the participant's home IP
 * into whatever logging pipeline the diagnostics end up in.
 */

export type ConnectionRoute = 'direct' | 'stun' | 'relay' | 'unknown'
export type IceProtocol = 'udp' | 'tcp' | 'unknown'
export type RelayProtocol = 'udp' | 'tcp' | 'tls'

/**
 * A coarse verdict, for showing a person one word instead of six numbers.
 *
 * `disconnected` is a state, not a measurement, so it is set by the caller
 * rather than derived from stats.
 */
export type ConnectionHealth = 'excellent' | 'good' | 'fair' | 'poor' | 'critical' | 'disconnected'

export interface MediaDirectionStats {
  /** Null until two samples exist. */
  kbps: number | null
  /** Percentage of packets lost, 0–100. Null when the browser reports neither. */
  packetLossPercent: number | null
  jitterMs: number | null
}

export interface VideoStats extends MediaDirectionStats {
  width: number | null
  height: number | null
  fps: number | null
}

export interface CallTrackDiagnostics {
  source: 'microphone' | 'camera' | 'screen_share' | 'screen_share_audio' | 'unknown'
  kind: 'audio' | 'video' | null
  local: boolean
  state: 'unsubscribed' | 'muted' | 'ended' | 'live' | 'unknown'
}

export interface CallMediaDiagnostics {
  /** First local publication and remote subscription, measured from the original join. */
  startupMs: {
    microphone: number | null
    camera: number | null
    remoteAudio: number | null
    remoteVideo: number | null
  }
  tracks: CallTrackDiagnostics[]
  /** Null until a microphone track with event support is observed. */
  microphoneInterruptions: number | null
  lastMicrophoneInterruption: 'muted' | 'ended' | null
  reconnects: number
  reconnectingMs: number
  lastReconnectMs: number | null
}

export interface CallDiagnostics {
  /** When this sample was taken, as epoch milliseconds. */
  measuredAt: number
  route: ConnectionRoute
  /** Transport between this device and its first hop. */
  protocol: IceProtocol
  /** For a relay, how this device reaches the TURN server. */
  relayProtocol: RelayProtocol | null
  /** The far end's candidate type — `relay` on both sides means two relays. */
  remoteCandidateType: string | null
  /** Round trip to the media server, from ICE consent checks. */
  rttMs: number | null
  /**
   * The estimator's view of spare upstream capacity. Chromium only; `null`
   * elsewhere, and it is an estimate even where present.
   */
  availableOutgoingKbps: number | null
  audioIn: MediaDirectionStats
  audioOut: MediaDirectionStats
  /** Samples concealed by receivers across the current inbound audio streams. */
  concealedAudioSamples?: number | null
  videoIn: VideoStats
  videoOut: VideoStats
  /** Total across every track, which is what a data cap is spent on. */
  totalInKbps: number | null
  totalOutKbps: number | null
  health: ConnectionHealth
  /** Included in call samples. The standalone RTC stats collector has no call lifecycle. */
  media?: CallMediaDiagnostics
}

/**
 * Where each grade ends. A value at or below the bound earns that grade.
 *
 * These are judgement, not measurement, and they are exposed so you can
 * disagree. The defaults suit speech on mobile networks: 150ms of round trip
 * is imperceptible in conversation, 300ms is noticeable, beyond 500ms people
 * start talking over each other. Loss matters more than latency for
 * intelligibility, which is why its bands are tighter.
 *
 * The limits worth knowing: these are instantaneous samples, so a single
 * reading says little — `classifyHealth` is meant to be fed a smoothed value
 * or read repeatedly. And they describe *this* leg to the SFU only; they
 * cannot see the other participant's link, which may be far worse.
 */
export interface HealthThresholds {
  /** Upper bound of each grade, in milliseconds. */
  rttMs: { excellent: number; good: number; fair: number; poor: number }
  /** Upper bound of each grade, as a percentage. */
  packetLossPercent: { excellent: number; good: number; fair: number; poor: number }
  /** Upper bound of each grade, in milliseconds. */
  jitterMs: { excellent: number; good: number; fair: number; poor: number }
}

export const DEFAULT_HEALTH_THRESHOLDS: HealthThresholds = {
  rttMs: { excellent: 150, good: 300, fair: 500, poor: 900 },
  packetLossPercent: { excellent: 0.5, good: 2, fair: 5, poor: 10 },
  jitterMs: { excellent: 20, good: 40, fair: 80, poor: 150 },
}

const GRADES = ['excellent', 'good', 'fair', 'poor', 'critical'] as const
type Grade = (typeof GRADES)[number]

function gradeOf(
  value: number | null,
  bounds: { excellent: number; good: number; fair: number; poor: number },
): Grade | null {
  if (value === null) return null
  if (value <= bounds.excellent) return 'excellent'
  if (value <= bounds.good) return 'good'
  if (value <= bounds.fair) return 'fair'
  if (value <= bounds.poor) return 'poor'
  return 'critical'
}

/**
 * The worst of the three measures wins.
 *
 * Averaging them would let 12% packet loss hide behind a good RTT, and a call
 * with 12% loss is unusable whatever its latency.
 */
export function classifyHealth(
  sample: { rttMs: number | null; packetLossPercent: number | null; jitterMs: number | null },
  thresholds: HealthThresholds = DEFAULT_HEALTH_THRESHOLDS,
): ConnectionHealth {
  const grades = [
    gradeOf(sample.rttMs, thresholds.rttMs),
    gradeOf(sample.packetLossPercent, thresholds.packetLossPercent),
    gradeOf(sample.jitterMs, thresholds.jitterMs),
  ].filter((grade): grade is Grade => grade !== null)
  if (grades.length === 0) return 'good'
  let worst: Grade = 'excellent'
  for (const grade of grades) {
    if (GRADES.indexOf(grade) > GRADES.indexOf(worst)) worst = grade
  }
  return worst
}

type Stat = Record<string, unknown> & { id: string; type: string }

function isStat(value: unknown): value is Stat {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'type' in value &&
    typeof value.type === 'string'
  )
}

function asStats(report: Iterable<unknown>): Map<string, Stat> {
  const byId = new Map<string, Stat>()
  for (const entry of report) {
    // An RTCStatsReport iterates as [id, stat] pairs; bare stats are accepted
    // too, because that is what a hand-built fixture looks like in a test.
    const stat = Array.isArray(entry) ? entry[1] : entry
    if (isStat(stat)) byId.set(stat.id, stat)
  }
  return byId
}

function selectedPair(stats: Map<string, Stat>): Stat | undefined {
  for (const stat of stats.values()) {
    if (stat.type === 'transport' && typeof stat['selectedCandidatePairId'] === 'string') {
      const pair = stats.get(stat['selectedCandidatePairId'])
      if (pair !== undefined) return pair
    }
  }
  // Firefox reports no transport stats; it flags the pair itself.
  for (const stat of stats.values()) {
    if (
      stat.type === 'candidate-pair' &&
      (stat['selected'] === true || (stat['nominated'] === true && stat['state'] === 'succeeded'))
    ) {
      return stat
    }
  }
  return undefined
}

/** Merge track-scoped reports. Preserve one coherent transport and count each RTP stream once. */
export function mergeCallStats(reports: Iterable<unknown>[]): Iterable<unknown> | undefined {
  if (reports.length === 0) return undefined
  let transport: Map<string, Stat> | undefined
  const media = new Map<string, Stat>()
  for (const report of reports) {
    const stats = asStats(report)
    if (transport === undefined && selectedPair(stats) !== undefined) transport = stats
    for (const stat of stats.values()) {
      if (
        stat.type === 'inbound-rtp' ||
        stat.type === 'outbound-rtp' ||
        stat.type === 'remote-inbound-rtp'
      ) {
        media.set(stat.id, stat)
      }
    }
  }
  return [
    ...Array.from(transport?.values() ?? []).filter((stat) => !media.has(stat.id)),
    ...media.values(),
  ]
}

function num(stat: Stat | undefined, key: string): number | null {
  if (stat === undefined) return null
  const value = stat[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function str(stat: Stat | undefined, key: string): string | null {
  if (stat === undefined) return null
  const value = stat[key]
  return typeof value === 'string' ? value : null
}

/** A snapshot of the counters a rate has to be derived from. */
interface Sample {
  at: number
  /** Keyed by `${type}:${kind}` — summed across tracks of the same kind. */
  bytes: Map<string, number>
  packets: Map<string, { received: number; lost: number }>
}

function emptyDirection(): MediaDirectionStats {
  return { kbps: null, packetLossPercent: null, jitterMs: null }
}

function emptyVideo(): VideoStats {
  return { ...emptyDirection(), width: null, height: null, fps: null }
}

function rate(
  current: number | null,
  previous: number | undefined,
  seconds: number,
): number | null {
  if (current === null || previous === undefined || seconds <= 0) return null
  const delta = current - previous
  // A counter that went backwards means the transport was replaced (an ICE
  // restart does this). Reporting a negative bitrate is worse than no answer.
  if (delta < 0) return null
  return Math.round((delta * 8) / seconds / 1000)
}

/**
 * Turns successive stats reports into rates and a health grade.
 *
 * One collector per call. It is stateful on purpose: a bitrate is a
 * difference, and the only alternative — asking the caller to keep the
 * previous report — pushes the arithmetic into every application.
 */
export class DiagnosticsCollector {
  private previous: Sample | null = null
  private readonly thresholds: HealthThresholds

  constructor(thresholds: HealthThresholds = DEFAULT_HEALTH_THRESHOLDS) {
    this.thresholds = thresholds
  }

  /** Forgets the previous sample, so the next rate is not computed across a gap. */
  reset(): void {
    this.previous = null
  }

  collect(report: Iterable<unknown> | undefined, now: number = Date.now()): CallDiagnostics {
    const base: CallDiagnostics = {
      measuredAt: now,
      route: 'unknown',
      protocol: 'unknown',
      relayProtocol: null,
      remoteCandidateType: null,
      rttMs: null,
      availableOutgoingKbps: null,
      audioIn: emptyDirection(),
      audioOut: emptyDirection(),
      concealedAudioSamples: null,
      videoIn: emptyVideo(),
      videoOut: emptyVideo(),
      totalInKbps: null,
      totalOutKbps: null,
      health: 'good',
    }
    if (report === undefined) return base

    const stats = asStats(report)
    const pair = selectedPair(stats)

    if (pair !== undefined) {
      const local =
        typeof pair['localCandidateId'] === 'string'
          ? stats.get(pair['localCandidateId'])
          : undefined
      const remote =
        typeof pair['remoteCandidateId'] === 'string'
          ? stats.get(pair['remoteCandidateId'])
          : undefined
      const candidateType = str(local, 'candidateType')
      base.route =
        candidateType === 'relay'
          ? 'relay'
          : candidateType === 'srflx' || candidateType === 'prflx'
            ? 'stun'
            : candidateType === 'host'
              ? 'direct'
              : 'unknown'
      const protocol = str(local, 'protocol')
      base.protocol = protocol === 'udp' || protocol === 'tcp' ? protocol : 'unknown'
      const relay = str(local, 'relayProtocol')
      base.relayProtocol =
        base.route === 'relay' && (relay === 'udp' || relay === 'tcp' || relay === 'tls')
          ? relay
          : null
      base.remoteCandidateType = str(remote, 'candidateType')
      const rtt = num(pair, 'currentRoundTripTime')
      base.rttMs = rtt === null ? null : Math.round(rtt * 1000)
      const available = num(pair, 'availableOutgoingBitrate')
      base.availableOutgoingKbps = available === null ? null : Math.round(available / 1000)
    }

    // ── gather the counters, summed per direction and kind ───────────────────
    const sample: Sample = { at: now, bytes: new Map(), packets: new Map() }
    const add = (map: Map<string, number>, key: string, value: number | null): void => {
      if (value === null) return
      map.set(key, (map.get(key) ?? 0) + value)
    }

    let videoInWidth: number | null = null
    let videoInHeight: number | null = null
    let videoInFps: number | null = null
    let videoOutWidth: number | null = null
    let videoOutHeight: number | null = null
    let videoOutFps: number | null = null
    const jitter = new Map<string, number>()

    for (const stat of stats.values()) {
      const kind = str(stat, 'kind') ?? str(stat, 'mediaType')
      if (kind !== 'audio' && kind !== 'video') continue

      if (stat.type === 'inbound-rtp') {
        const key = `in:${kind}`
        add(sample.bytes, key, num(stat, 'bytesReceived'))
        const received = num(stat, 'packetsReceived') ?? 0
        const lost = num(stat, 'packetsLost') ?? 0
        const totals = sample.packets.get(key) ?? { received: 0, lost: 0 }
        sample.packets.set(key, { received: totals.received + received, lost: totals.lost + lost })
        const jitterSeconds = num(stat, 'jitter')
        if (jitterSeconds !== null) {
          jitter.set(key, Math.max(jitter.get(key) ?? 0, jitterSeconds * 1000))
        }
        if (kind === 'audio') {
          const concealed = num(stat, 'concealedSamples')
          if (concealed !== null) {
            base.concealedAudioSamples = (base.concealedAudioSamples ?? 0) + concealed
          }
        } else {
          videoInWidth = num(stat, 'frameWidth') ?? videoInWidth
          videoInHeight = num(stat, 'frameHeight') ?? videoInHeight
          videoInFps = num(stat, 'framesPerSecond') ?? videoInFps
        }
      } else if (stat.type === 'outbound-rtp') {
        const key = `out:${kind}`
        add(sample.bytes, key, num(stat, 'bytesSent'))
        if (kind === 'video') {
          // Simulcast means several outbound-rtp entries; the widest is the
          // top rung currently being sent, which is the honest answer to
          // "what resolution am I publishing?".
          const width = num(stat, 'frameWidth')
          if (width !== null && (videoOutWidth === null || width > videoOutWidth)) {
            videoOutWidth = width
            videoOutHeight = num(stat, 'frameHeight')
            videoOutFps = num(stat, 'framesPerSecond')
          }
        }
      } else if (stat.type === 'remote-inbound-rtp') {
        // The far end's view of what we sent: the only place outbound loss
        // and jitter exist at all.
        const key = `out:${kind}`
        const lost = num(stat, 'packetsLost')
        const sent = num(stats.get(str(stat, 'localId') ?? ''), 'packetsSent')
        const received =
          num(stat, 'packetsReceived') ??
          (sent === null || lost === null ? num(stat, 'packetsSent') : sent - lost)
        if (lost !== null && received !== null && received >= 0) {
          const totals = sample.packets.get(key) ?? { received: 0, lost: 0 }
          sample.packets.set(key, {
            received: totals.received + received,
            lost: totals.lost + lost,
          })
        }
        const jitterSeconds = num(stat, 'jitter')
        if (jitterSeconds !== null) {
          jitter.set(key, Math.max(jitter.get(key) ?? 0, jitterSeconds * 1000))
        }
      }
    }

    const seconds = this.previous === null ? 0 : (now - this.previous.at) / 1000
    const previousBytes = this.previous?.bytes
    const previousPackets = this.previous?.packets

    const direction = (key: string): MediaDirectionStats => {
      const current = sample.packets.get(key)
      const before = previousPackets?.get(key)
      let loss: number | null = null
      if (current !== undefined && before !== undefined) {
        const received = current.received - before.received
        const lost = current.lost - before.lost
        const total = received + lost
        // Loss over the interval, not since the call began: a brief outage ten
        // minutes ago should not still be dragging the current reading down.
        if (total > 0 && lost >= 0) loss = Math.round((lost / total) * 1000) / 10
      }
      const jitterMs = jitter.get(key)
      return {
        kbps: rate(sample.bytes.get(key) ?? null, previousBytes?.get(key), seconds),
        packetLossPercent: loss,
        jitterMs: jitterMs === undefined ? null : Math.round(jitterMs * 10) / 10,
      }
    }

    base.audioIn = direction('in:audio')
    base.audioOut = direction('out:audio')
    base.videoIn = {
      ...direction('in:video'),
      width: videoInWidth,
      height: videoInHeight,
      fps: videoInFps === null ? null : Math.round(videoInFps),
    }
    base.videoOut = {
      ...direction('out:video'),
      width: videoOutWidth,
      height: videoOutHeight,
      fps: videoOutFps === null ? null : Math.round(videoOutFps),
    }

    const sum = (values: (number | null)[]): number | null =>
      values.every((value) => value === null)
        ? null
        : values.reduce((total, value) => (total ?? 0) + (value ?? 0), 0)
    base.totalInKbps = sum([base.audioIn.kbps, base.videoIn.kbps])
    base.totalOutKbps = sum([base.audioOut.kbps, base.videoOut.kbps])

    // Audio is what a call cannot survive losing, so it decides the grade.
    // Video loss on a congested link is the system working as intended.
    base.health = classifyHealth(
      {
        rttMs: base.rttMs,
        packetLossPercent: base.audioIn.packetLossPercent ?? base.audioOut.packetLossPercent,
        jitterMs: base.audioIn.jitterMs ?? base.audioOut.jitterMs,
      },
      this.thresholds,
    )

    this.previous = sample
    return base
  }
}
