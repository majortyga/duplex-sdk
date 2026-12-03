import type { DuplexCall, Peer } from './call.js'

export type BrowserMicrophoneState = 'live' | 'muted' | 'ended'

export interface BrowserCallMonitorOptions {
  /** Explicit opt-in to screen wake lock while the call and page are active. */
  keepScreenAwake?: boolean
  onVisibilityChange?: (state: DocumentVisibilityState) => void
  onNetworkChange?: (online: boolean) => void
  onAudioPlaybackBlocked?: () => void
  onPageLifecycle?: (event: 'shown' | 'hidden', persisted: boolean) => void
  onMicrophoneState?: (state: BrowserMicrophoneState) => void
}

/** Monitor a browser call. Calling the returned function releases its resources. */
export function monitorBrowserCall(
  call: Pick<DuplexCall, 'state' | 'on' | 'canPlayAudio'> & Partial<Pick<DuplexCall, 'peers'>>,
  options: BrowserCallMonitorOptions = {},
): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || call.state === 'left') {
    return () => undefined
  }

  const events = new AbortController()
  let wakeLock: WakeLockSentinel | null = null
  let requesting = false
  let microphone: MediaStreamTrack | undefined
  let microphoneEvents: AbortController | undefined

  const wantsWakeLock = () =>
    !events.signal.aborted &&
    options.keepScreenAwake === true &&
    document.visibilityState === 'visible' &&
    (call.state === 'connected' || call.state === 'reconnecting')

  async function updateWakeLock(): Promise<void> {
    if (!wantsWakeLock()) {
      const held = wakeLock
      wakeLock = null
      if (held !== null && !held.released) await held.release().catch(() => undefined)
      return
    }
    if (requesting || (wakeLock !== null && !wakeLock.released)) return
    if (typeof navigator.wakeLock?.request !== 'function') return

    requesting = true
    try {
      const held = await navigator.wakeLock.request('screen')
      if (wantsWakeLock()) wakeLock = held
      else await held.release()
    } catch {
      // Hidden pages, low battery and user policy may all deny the request.
    } finally {
      requesting = false
    }
  }

  const unwatchState = call.on('state', (state) => {
    if (state === 'left') stop()
    else void updateWakeLock()
  })
  const unwatchAudio = call.on('audio', (canPlay) => {
    if (!canPlay) options.onAudioPlaybackBlocked?.()
  })
  const onMicrophoneState = options.onMicrophoneState
  function watchMicrophone(peers: Peer[]): void {
    const next = peers.find((peer) => peer.isLocal)?.microphone?.mediaStreamTrack
    if (microphone === next || onMicrophoneState === undefined) return
    microphoneEvents?.abort()
    microphone = next
    if (next === undefined) return
    microphoneEvents = new AbortController()
    const signal = microphoneEvents.signal
    next.addEventListener('mute', () => onMicrophoneState('muted'), { signal })
    next.addEventListener('unmute', () => onMicrophoneState('live'), { signal })
    next.addEventListener('ended', () => onMicrophoneState('ended'), { signal })
    onMicrophoneState(next.readyState === 'ended' ? 'ended' : next.muted ? 'muted' : 'live')
  }
  const unwatchPeers =
    onMicrophoneState === undefined ? undefined : call.on('peers', watchMicrophone)

  function stop(): void {
    events.abort()
    unwatchState()
    unwatchAudio()
    unwatchPeers?.()
    microphoneEvents?.abort()
    void updateWakeLock()
  }

  document.addEventListener(
    'visibilitychange',
    () => {
      options.onVisibilityChange?.(document.visibilityState)
      void updateWakeLock()
    },
    { signal: events.signal },
  )
  window.addEventListener('online', () => options.onNetworkChange?.(true), {
    signal: events.signal,
  })
  window.addEventListener('offline', () => options.onNetworkChange?.(false), {
    signal: events.signal,
  })
  window.addEventListener(
    'pageshow',
    (event) => options.onPageLifecycle?.('shown', event.persisted),
    {
      signal: events.signal,
    },
  )
  window.addEventListener(
    'pagehide',
    (event) => options.onPageLifecycle?.('hidden', event.persisted),
    {
      signal: events.signal,
    },
  )
  if (onMicrophoneState !== undefined) watchMicrophone(call.peers ?? [])
  if (!call.canPlayAudio) options.onAudioPlaybackBlocked?.()
  void updateWakeLock()

  return stop
}
