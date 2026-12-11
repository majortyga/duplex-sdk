/**
 * Media quality profiles.
 *
 * A profile is a *ceiling*, not a target. WebRTC's own bandwidth estimator,
 * plus LiveKit's simulcast and dynacast, already move quality up and down
 * continuously and far faster than application code can react - so the useful
 * thing for an SDK to decide is how much it is ever allowed to ask for, and
 * how many rungs down the ladder it can fall before video stops. Writing a
 * competing bitrate controller on top of that produces two controllers
 * fighting, which is worse than either alone.
 *
 * ### Where the numbers come from
 *
 * The resolutions, bitrates and frame rates are `VideoPresets` and
 * `AudioPresets` from `livekit-client`, unchanged. They are not guesses of
 * ours: they ship with the transport, are what its congestion control is
 * tuned against, and change with it. Inventing our own ladder would mean
 * maintaining numbers we have no way to re-derive. What is ours is the
 * *selection* - which preset each profile caps at, which simulcast rungs
 * exist beneath it, and how audio is protected.
 *
 * Measured on this hardware: see `docs/sdk/README.md` for the bitrates
 * actually observed per profile, and for what was not measured.
 *
 * ### Audio first
 *
 * Audio gets forward error correction (`red`) and discontinuous transmission
 * (`dtx`) on every profile, and never simulcasts - there is one audio stream
 * and it is small. Video carries the whole simulcast ladder, so when the
 * estimator runs short it is video that loses a rung. That ordering is the
 * transport's, not something this file imposes; what this file does is refuse
 * to publish video wide enough to crowd audio out in the first place, and
 * `DuplexCall` will suspend video outright rather than let a call go silent.
 */

import { AudioPresets, ScreenSharePresets, VideoPreset, VideoPresets } from 'livekit-client'

/**
 * Opus speech bitrates for links that cannot carry more.
 *
 * Wideband Opus speech is intelligible at 16 kbps and clean at 24; below 16 the
 * encoder falls back to narrowband and consonants start to smear, which is why
 * 16 is the floor rather than the 12 kbps `AudioPresets.telephone` ships with.
 * At 20 ms packets the IP, UDP and RTP headers alone add about 16 kbps, as much
 * as the audio itself, so at these sizes redundancy (`redundantAudio`) is off:
 * sending every frame twice would double a stream that is already mostly overhead.
 */
export const OPUS_SPEECH_16K = { maxBitrate: 16_000 } as const
export const OPUS_SPEECH_24K = { maxBitrate: 24_000 } as const

/** The lowest audio bitrate the SDK will ever configure, in kbps. */
export const MIN_AUDIO_KBPS = 16
/** The highest an application may ask for, in kbps. Past this Opus gains nothing for speech. */
export const MAX_AUDIO_KBPS = 128

/** An audio bitrate in kbps, forced into the range Opus is useful in. */
export function clampAudioKbps(kbps: number): number {
  if (!Number.isFinite(kbps)) return MIN_AUDIO_KBPS
  return Math.min(MAX_AUDIO_KBPS, Math.max(MIN_AUDIO_KBPS, Math.round(kbps)))
}

export type MediaQualityProfile = 'audio-saver' | 'low' | 'balanced' | 'high' | 'hd' | 'auto'

export interface QualityProfileShape {
  /** One line, suitable for a settings menu. */
  readonly label: string
  readonly intendedFor: string
  /** The best video this profile will ever publish. Null means audio only. */
  readonly video: VideoPreset | null
  /**
   * Extra rungs published alongside the main one, so a receiver on a worse
   * link can be sent something rather than nothing. Lowest first.
   */
  readonly simulcastLayers: readonly VideoPreset[]
  readonly audio: { readonly maxBitrate: number }
  /**
   * Send each audio frame twice (RED), so one lost packet costs nothing. It
   * roughly doubles the audio bitrate, so it is off where audio is already
   * squeezed and the link is the problem rather than the loss.
   */
  readonly redundantAudio: boolean
  /**
   * The most a shared screen is ever captured and sent at.
   *
   * Separate from `video` because screen content is a different problem: it is
   * mostly still, so frames are wasted and sharpness is not. Left alone,
   * LiveKit captures a shared screen at 1080p30 and sends it at up to 2.5 Mbps
   * whatever the camera profile is - more than most uplinks carry. The send
   * queue builds, the picture lags, and the presenter's microphone, which shares
   * that uplink, starts to stutter. A ceiling per profile keeps the share inside
   * what the profile promised to cost.
   */
  readonly screenShare: VideoPreset
  /** False makes this an audio-only client that never downloads video. */
  readonly receiveVideo: boolean
  /**
   * How the encoder gives way under pressure. `balanced` lets both resolution
   * and frame rate fall, which is right for faces; `maintain-framerate` keeps
   * motion smooth at the cost of sharpness and suits screen content poorly.
   */
  readonly degradationPreference: RTCDegradationPreference
  /** Upper bound on total send bitrate, for documentation and the dashboard. */
  readonly approximateSendKbps: number
}

/**
 * `auto` deliberately caps high and publishes the full ladder: the point is to
 * let the estimator choose, so a low ceiling would defeat it. `balanced` caps
 * at 360p instead - a fixed, predictable cost per participant, which is what
 * you want when you are paying for the bandwidth.
 */
export const QUALITY_PROFILES: Record<MediaQualityProfile, QualityProfileShape> = {
  'audio-saver': {
    label: 'Audio saver',
    intendedFor: 'Extremely limited bandwidth - audio only, and no video is downloaded either',
    video: null,
    simulcastLayers: [],
    audio: OPUS_SPEECH_16K,
    redundantAudio: false,
    receiveVideo: false,
    degradationPreference: 'balanced',
    approximateSendKbps: 16,
    screenShare: ScreenSharePresets.h360fps3,
  },
  low: {
    label: 'Low',
    intendedFor: 'Poor mobile internet',
    video: VideoPresets.h180,
    simulcastLayers: [VideoPresets.h90],
    audio: OPUS_SPEECH_24K,
    redundantAudio: false,
    receiveVideo: true,
    degradationPreference: 'balanced',
    approximateSendKbps: 184,
    screenShare: new VideoPreset(1280, 720, 400_000, 5, 'medium'),
  },
  balanced: {
    label: 'Balanced',
    intendedFor: 'Normal mobile connectivity - the default',
    video: VideoPresets.h360,
    simulcastLayers: [VideoPresets.h90, VideoPresets.h180],
    audio: AudioPresets.speech,
    redundantAudio: true,
    receiveVideo: true,
    degradationPreference: 'balanced',
    approximateSendKbps: 474,
    screenShare: ScreenSharePresets.h720fps5,
  },
  high: {
    label: 'High',
    intendedFor: 'Stable broadband',
    video: VideoPresets.h720,
    simulcastLayers: [VideoPresets.h180, VideoPresets.h360],
    audio: AudioPresets.music,
    redundantAudio: true,
    receiveVideo: true,
    degradationPreference: 'balanced',
    approximateSendKbps: 1748,
    screenShare: ScreenSharePresets.h720fps15,
  },
  hd: {
    label: 'HD',
    intendedFor: 'High-quality video communication on a link with headroom',
    video: VideoPresets.h1080,
    simulcastLayers: [VideoPresets.h360, VideoPresets.h540],
    audio: AudioPresets.musicHighQuality,
    redundantAudio: true,
    receiveVideo: true,
    degradationPreference: 'balanced',
    approximateSendKbps: 3096,
    screenShare: ScreenSharePresets.h1080fps15,
  },
  auto: {
    label: 'Automatic',
    intendedFor: 'Network-adaptive: caps high and lets congestion control pick a rung',
    video: VideoPresets.h720,
    simulcastLayers: [VideoPresets.h180, VideoPresets.h360],
    audio: AudioPresets.speech,
    redundantAudio: true,
    receiveVideo: true,
    degradationPreference: 'balanced',
    approximateSendKbps: 1724,
    screenShare: ScreenSharePresets.h720fps15,
  },
}

export const DEFAULT_QUALITY_PROFILE: MediaQualityProfile = 'auto'

/** What a profile means, for a settings screen or the diagnostics panel. */
export interface QualityProfileSummary {
  profile: MediaQualityProfile
  label: string
  intendedFor: string
  video: { width: number; height: number; maxKbps: number; maxFps: number } | null
  audioKbps: number
  receivesVideo: boolean
  approximateSendKbps: number
}

export function describeQualityProfile(profile: MediaQualityProfile): QualityProfileSummary {
  const shape = QUALITY_PROFILES[profile]
  return {
    profile,
    label: shape.label,
    intendedFor: shape.intendedFor,
    video:
      shape.video === null
        ? null
        : {
            width: shape.video.width,
            height: shape.video.height,
            maxKbps: Math.round((shape.video.encoding.maxBitrate ?? 0) / 1000),
            maxFps: shape.video.encoding.maxFramerate ?? 0,
          },
    audioKbps: Math.round(shape.audio.maxBitrate / 1000),
    receivesVideo: shape.receiveVideo,
    approximateSendKbps: shape.approximateSendKbps,
  }
}

/**
 * Written out rather than taken from `Object.keys`, which returns `string[]`.
 * Adding a profile without adding it here is a type error, which is the point.
 */
const ALL_PROFILES: readonly MediaQualityProfile[] = [
  'audio-saver',
  'low',
  'balanced',
  'high',
  'hd',
  'auto',
]

export function listQualityProfiles(): QualityProfileSummary[] {
  return ALL_PROFILES.map(describeQualityProfile)
}
