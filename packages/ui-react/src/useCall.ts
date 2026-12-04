'use client'

import {
  joinCall,
  toCallError,
  type CallMessage,
  type CallOptions,
  type CallState,
  type DeviceKind,
  type DuplexCall,
  type DuplexCallError,
  type LeftReason,
  type Peer,
  type ScreenShareOptions,
  type SendMessageOptions,
} from '@duplex-sdk/client'
import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * The hook the components are built on, and the one you reach for when you want
 * your own layout. Works the same in React DOM and React Native.
 *
 * It owns exactly one thing: the lifecycle of a call and the roster it produces.
 * Everything visual is left to you, because a call SDK that dictates markup is
 * one you spend the project fighting.
 */

export interface UseCallOptions extends Pick<
  CallOptions,
  'audio' | 'receiveVideo' | 'forceRelay' | 'audioProcessing'
> {
  /** From `POST /v1/tokens`. Null holds the hook idle - useful while you fetch it. */
  token: string | null
  /** From the same response. */
  url: string | null
  /** Publish the camera on join. Default false. */
  camera?: boolean
  /** Publish the microphone on join. Default true. */
  microphone?: boolean
  onError?(error: DuplexCallError): void
  /** Data messages from other participants. */
  onMessage?(message: CallMessage): void
}

export interface UseCallResult {
  peers: Peer[]
  state: CallState | 'idle'
  /** Why the call ended, once `state` is `left`. */
  leftReason: LeftReason | null
  /** You, or null before the call connects. */
  me: Peer | null
  /** Everyone else. The common case for a grid. */
  others: Peer[]
  /** Reflects what is actually live, not what was last requested. */
  isCameraOn: boolean
  isMicrophoneOn: boolean
  /** True while you are sharing your screen, including after the browser's own Stop sharing button. */
  isScreenSharing: boolean
  /** False where this runtime cannot capture a screen. Hide the button then. */
  canShareScreen: boolean
  /** Everyone, you included, whose screen is on show right now. */
  screenSharers: Peer[]
  /** False while the browser is blocking autoplay - offer `startAudio`. */
  canPlayAudio: boolean
  audioMode: 'auto' | 'manual'
  /** These never reject: failures land in `error` and `onError`. */
  setCamera(on: boolean): Promise<void>
  setMicrophone(on: boolean): Promise<void>
  /** Resolves to whether you are sharing afterwards; closing the picker is not an error. */
  setScreenShare(on: boolean, options?: ScreenShareOptions): Promise<boolean>
  flipCamera(): Promise<void>
  switchDevice(kind: DeviceKind, deviceId: string): Promise<void>
  /** Call from a click or tap. */
  startAudio(): Promise<void>
  sendMessage(payload: string | Uint8Array, options?: SendMessageOptions): Promise<void>
  leave(): Promise<void>
  error: DuplexCallError | null
  /** The underlying call, for anything this hook does not wrap. */
  call: DuplexCall | null
}

export function useCall(options: UseCallOptions): UseCallResult {
  const { token, url, camera = false, microphone = true, audio = 'auto' } = options

  const [peers, setPeers] = useState<Peer[]>([])
  const [state, setState] = useState<CallState | 'idle'>('idle')
  const [error, setError] = useState<DuplexCallError | null>(null)
  const [canPlayAudio, setCanPlayAudio] = useState(true)
  const [leftReason, setLeftReason] = useState<LeftReason | null>(null)
  const [call, setCall] = useState<DuplexCall | null>(null)
  const callRef = useRef<DuplexCall | null>(null)

  // Held in refs so a caller passing inline arrows does not tear the call down
  // and rebuild it on every render.
  const onErrorRef = useRef(options.onError)
  const onMessageRef = useRef(options.onMessage)
  useEffect(() => {
    onErrorRef.current = options.onError
    onMessageRef.current = options.onMessage
  })

  /**
   * Join-time intent, in a ref rather than a dependency.
   *
   * These say what to do *when joining*. Listed as effect dependencies, a
   * caller who wires `camera` to their own toggle would tear the call down and
   * rejoin every time somebody muted.
   */
  const intentRef = useRef(options)
  intentRef.current = options

  const report = useCallback((caught: unknown) => {
    const failure = toCallError(caught)
    setError(failure)
    onErrorRef.current?.(failure)
  }, [])

  useEffect(() => {
    if (token === null || url === null) {
      return
    }

    let cancelled = false
    let joinedCall: DuplexCall | null = null
    setState('connecting')
    setError(null)
    setLeftReason(null)

    const intent = intentRef.current
    joinCall({
      token,
      url,
      camera: intent.camera ?? false,
      microphone: intent.microphone ?? true,
      audio: intent.audio ?? 'auto',
      ...(intent.receiveVideo === undefined ? {} : { receiveVideo: intent.receiveVideo }),
      ...(intent.forceRelay === undefined ? {} : { forceRelay: intent.forceRelay }),
      ...(intent.audioProcessing === undefined ? {} : { audioProcessing: intent.audioProcessing }),
    })
      .then((joined) => {
        // Strict Mode mounts, unmounts and remounts. Without this the first
        // call is orphaned and the person appears in the room twice.
        if (cancelled) {
          void joined.leave()
          return
        }
        joinedCall = joined
        callRef.current = joined
        setCall(joined)
        setPeers(joined.peers)
        setState(joined.state)
        setCanPlayAudio(joined.canPlayAudio)
        joined.on('peers', setPeers)
        joined.on('state', (next) => {
          setState(next)
          if (next === 'left') setLeftReason(joined.leftReason)
        })
        joined.on('audio', setCanPlayAudio)
        joined.on('error', report)
        joined.on('message', (message) => onMessageRef.current?.(message))
      })
      .catch((caught: unknown) => {
        if (cancelled) {
          return
        }
        report(caught)
        setState('idle')
      })

    return () => {
      cancelled = true
      void joinedCall?.leave()
      callRef.current = null
      setCall(null)
      setPeers([])
      setState('idle')
    }
    // Token and url only - see `intentRef` above for why the device flags are
    // deliberately not here. A new token means a different call; a toggled
    // microphone does not.
  }, [token, url, report])

  const guarded = useCallback(
    async (run: (current: DuplexCall) => Promise<void>) => {
      const current = callRef.current
      if (current === null) return
      try {
        await run(current)
      } catch (caught) {
        report(caught)
      }
    },
    [report],
  )

  const setCamera = useCallback((on: boolean) => guarded((c) => c.setCamera(on)), [guarded])
  const setMicrophone = useCallback((on: boolean) => guarded((c) => c.setMicrophone(on)), [guarded])
  const setScreenShare = useCallback(
    async (on: boolean, shareOptions?: ScreenShareOptions) => {
      const current = callRef.current
      if (current === null) return false
      try {
        return await current.setScreenShare(on, shareOptions)
      } catch (caught) {
        report(caught)
        return current.isScreenSharing
      }
    },
    [report],
  )
  const flipCamera = useCallback(() => guarded((c) => c.flipCamera()), [guarded])
  const switchDevice = useCallback(
    (kind: DeviceKind, deviceId: string) => guarded((c) => c.switchDevice(kind, deviceId)),
    [guarded],
  )
  const startAudio = useCallback(
    () =>
      guarded(async (c) => {
        await c.startAudio()
        setCanPlayAudio(c.canPlayAudio)
      }),
    [guarded],
  )
  const sendMessage = useCallback(
    (payload: string | Uint8Array, messageOptions?: SendMessageOptions) =>
      guarded((c) => c.sendMessage(payload, messageOptions)),
    [guarded],
  )
  const leave = useCallback(async () => {
    const current = callRef.current
    callRef.current = null
    await current?.leave().catch(report)
  }, [report])

  const me = peers.find((peer) => peer.isLocal) ?? null

  return {
    peers,
    state,
    leftReason,
    me,
    others: peers.filter((peer) => !peer.isLocal),
    // Before the call connects there is no live track to read, so report the
    // join intent; afterwards, the truth - including a camera the OS revoked.
    isCameraOn: me === null ? camera : me.camera !== null,
    isMicrophoneOn: me === null ? microphone : me.microphone !== null,
    isScreenSharing: me?.screenShare != null,
    canShareScreen: call?.canShareScreen ?? false,
    screenSharers: peers.filter((peer) => peer.screenShare != null),
    canPlayAudio,
    audioMode: audio,
    setCamera,
    setMicrophone,
    setScreenShare,
    flipCamera,
    switchDevice,
    startAudio,
    sendMessage,
    leave,
    error,
    call,
  }
}
