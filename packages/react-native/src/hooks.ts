import { useEffect, useRef, useState } from 'react'
import {
  toCallError,
  type CallDiagnostics,
  type CallState,
  type DuplexCallError,
} from '@duplex-sdk/client'
import {
  joinCall,
  type DuplexParticipant,
  type NativeCallOptions,
  type NativeDuplexCall,
} from './native.js'

export interface UseCallOptions extends NativeCallOptions {
  enabled?: boolean
}

export function useCallState(call: NativeDuplexCall | null) {
  const [snapshot, setSnapshot] = useState(() => readCall(call))
  const [diagnostics, setDiagnostics] = useState<CallDiagnostics | null>(null)
  const [clock, setClock] = useState(Date.now)
  useEffect(() => {
    setSnapshot(readCall(call))
    setDiagnostics(null)
    setClock(Date.now())
    if (call === null) return
    const refresh = () => setSnapshot(readCall(call))
    const stops = [
      call.on('peers', refresh),
      call.on('state', refresh),
      call.on('health', refresh),
      call.on('videoSuspended', refresh),
      call.on('diagnostics', setDiagnostics),
    ]
    return () => stops.forEach((stop) => stop())
  }, [call])
  const current = snapshot.call === call ? snapshot : readCall(call)
  useEffect(() => {
    if (call === null || current.state === 'left') return
    const timer = setInterval(() => setClock(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [call, current.state])
  return {
    ...current,
    diagnostics: snapshot.call === call ? diagnostics : null,
    duration: call === null ? 0 : Math.max(0, Math.floor((clock - call.connectedAt) / 1_000)),
  }
}

function readCall(call: NativeDuplexCall | null) {
  const participants: DuplexParticipant[] = call?.peers ?? []
  const state: CallState | 'idle' = call?.state ?? 'idle'
  return {
    call,
    state,
    participants,
    isMicrophoneOn: call?.isMicrophoneOn ?? false,
    isCameraOn: call?.isCameraOn ?? false,
    isScreenSharing: call?.isScreenSharing ?? false,
    isVideoSuspended: call?.isVideoSuspended ?? false,
    connectionQuality: call?.connectionHealth ?? null,
  }
}

export function useCall(options: UseCallOptions) {
  const { token, url, enabled = true, signal } = options
  const intent = useRef(options)
  const pendingCall = useRef<AbortController | null>(null)
  const [call, setCall] = useState<NativeDuplexCall | null>(null)
  const [error, setError] = useState<DuplexCallError | null>(null)
  const [connecting, setConnecting] = useState(false)
  useEffect(() => {
    intent.current = options
  }, [options])
  useEffect(() => {
    setCall(null)
    setError(null)
    if (!enabled || signal?.aborted) {
      setConnecting(false)
      return
    }
    const pending = new AbortController()
    pendingCall.current = pending
    let active: NativeDuplexCall | undefined
    const abort = () => {
      pending.abort()
      void active?.leave().catch(() => undefined)
    }
    signal?.addEventListener('abort', abort)
    let mounted = true
    setConnecting(true)
    const onError = (failure: DuplexCallError) => {
      if (!mounted || pending.signal.aborted) return
      setError(failure)
      intent.current.onError?.(failure)
    }
    // Strict Mode can discard this effect before any native work starts.
    void Promise.resolve()
      .then(async () => {
        if (!mounted) return
        const opened = await joinCall({
          ...intent.current,
          token,
          url,
          signal: pending.signal,
          onError,
        })
        if (!mounted || pending.signal.aborted) {
          await opened.leave()
          return
        }
        active = opened
        setCall(opened)
      })
      .catch((failure: unknown) => onError(toCallError(failure)))
      .finally(() => {
        if (mounted) setConnecting(false)
      })
    return () => {
      mounted = false
      abort()
      signal?.removeEventListener('abort', abort)
      if (pendingCall.current === pending) pendingCall.current = null
    }
  }, [enabled, token, url, signal])

  const snapshot = useCallState(call)
  return {
    ...snapshot,
    state: connecting ? ('connecting' as const) : snapshot.state,
    error,
    setMicrophone: async (enabled: boolean) => call?.setMicrophone(enabled),
    setCamera: async (enabled: boolean) => call?.setCamera(enabled),
    /** Resolves to whether the screen is being shared afterwards. Cancelling the system prompt is not an error. */
    setScreenShare: async (enabled: boolean) => (await call?.setScreenShare(enabled)) ?? false,
    switchCamera: async () => call?.switchCamera(),
    leave: async () => {
      if (call === null) pendingCall.current?.abort()
      else await call.leave()
    },
  }
}
