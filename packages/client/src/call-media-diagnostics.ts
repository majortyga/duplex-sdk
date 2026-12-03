import { Track, type Room, type TrackPublication } from 'livekit-client'
import type { CallMediaDiagnostics, CallTrackDiagnostics } from './diagnostics.js'

function describeTrack(publication: TrackPublication, local: boolean): CallTrackDiagnostics {
  const track = publication.track?.mediaStreamTrack
  const source = publication.source
  return {
    source:
      source === Track.Source.Microphone ||
      source === Track.Source.Camera ||
      source === Track.Source.ScreenShare ||
      source === Track.Source.ScreenShareAudio
        ? source
        : 'unknown',
    kind:
      publication.kind === Track.Kind.Video
        ? 'video'
        : publication.kind === Track.Kind.Audio
          ? 'audio'
          : null,
    local,
    state:
      track === undefined
        ? local
          ? 'unknown'
          : 'unsubscribed'
        : track.readyState === 'ended'
          ? 'ended'
          : publication.isMuted || track.muted === true
            ? 'muted'
            : track.readyState === 'live'
              ? 'live'
              : 'unknown',
  }
}

export class CallMediaMonitor {
  readonly startup: CallMediaDiagnostics['startupMs'] = {
    microphone: null,
    camera: null,
    remoteAudio: null,
    remoteVideo: null,
  }
  microphoneInterruptions: number | null = null
  lastMicrophoneInterruption: CallMediaDiagnostics['lastMicrophoneInterruption'] = null
  private microphone: MediaStreamTrack | undefined

  private onMute = () => this.recordInterruption('muted')
  private onEnded = () => this.recordInterruption('ended')

  private recordInterruption(kind: 'muted' | 'ended'): void {
    this.microphoneInterruptions = (this.microphoneInterruptions ?? 0) + 1
    this.lastMicrophoneInterruption = kind
  }

  observe(room: Room): void {
    const track = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track
    const next = track?.mediaStreamTrack
    if (next === this.microphone) return
    this.stop()
    if (typeof next?.addEventListener !== 'function') return
    this.microphone = next
    this.microphoneInterruptions ??= 0
    next.addEventListener('mute', this.onMute)
    next.addEventListener('ended', this.onEnded)
  }

  stop(): void {
    this.microphone?.removeEventListener?.('mute', this.onMute)
    this.microphone?.removeEventListener?.('ended', this.onEnded)
    this.microphone = undefined
  }

  tracks(room: Room): CallTrackDiagnostics[] {
    return [
      ...Array.from(room.localParticipant.trackPublications.values(), (publication) =>
        describeTrack(publication, true),
      ),
      ...Array.from(room.remoteParticipants.values()).flatMap((participant) =>
        Array.from(participant.trackPublications.values(), (publication) =>
          describeTrack(publication, false),
        ),
      ),
    ]
  }
}
