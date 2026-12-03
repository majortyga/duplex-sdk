import {
  DuplexCall,
  DuplexCallError,
  testNetwork as probeNetwork,
  toCallError,
} from '@duplex-sdk/client'
import type { CallOptions, Peer, PeerTrack, PreCallOptions } from '@duplex-sdk/client'
import type * as LivekitNative from '@livekit/react-native'
import { Platform } from 'react-native'
import { createRuntime, type DuplexInitializationOptions } from './runtime.js'

export function mediaRuntime(): typeof LivekitNative {
  // Metro resolves this literal require while keeping native initialization lazy.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@livekit/react-native')
}

const runtime = createRuntime(Platform.OS, {
  register(mode) {
    mediaRuntime().registerGlobals({ autoConfigureAudioSession: mode === 'managed' })
  },
  async start() {
    // On iOS the native WebRTC engine activates/deactivates its own session as
    // playout and recording start and stop. Starting it here would double-activate it.
    if (Platform.OS === 'android') await mediaRuntime().AudioSession.startAudioSession()
  },
  async stop() {
    if (Platform.OS === 'android') await mediaRuntime().AudioSession.stopAudioSession()
  },
})

export function initializeDuplex(options?: DuplexInitializationOptions): void {
  runtime.initialize(options)
}

/** Present the iOS system route picker without changing audio session ownership. */
export async function showSystemAudioRoutes(): Promise<void> {
  if (Platform.OS === 'ios') await mediaRuntime().AudioSession.showAudioRoutePicker()
}

export interface DuplexAudioDevice {
  id: string
  label: string
  kind: 'default' | 'speaker' | 'earpiece' | 'headset' | 'bluetooth' | 'other'
}

export type DuplexMediaTrack = Pick<PeerTrack, 'kind'>
export type DuplexParticipant = Omit<Peer, 'camera' | 'microphone' | 'screenShare'> & {
  camera: DuplexMediaTrack | null
  microphone: DuplexMediaTrack | null
  screenShare?: DuplexMediaTrack | null
}

export interface NativeCallOptions extends Omit<CallOptions, 'audio'> {
  signal?: AbortSignal
  onError?: (error: DuplexCallError) => void
}

export type NativeDuplexCall = DuplexCall & {
  readonly connectedAt: number
  switchCamera(): Promise<void>
  getAvailableAudioDevices(): Promise<DuplexAudioDevice[]>
  setAudioDevice(id: string): Promise<void>
  setSpeakerEnabled(enabled: boolean): Promise<void>
  showAudioRoutePicker(): Promise<void>
}

const audioDevices = new Map<string, Omit<DuplexAudioDevice, 'id'>>([
  ['default', { kind: 'default', label: 'System default' }],
  ['force_speaker', { kind: 'speaker', label: 'Speaker' }],
  ['speaker', { kind: 'speaker', label: 'Speaker' }],
  ['earpiece', { kind: 'earpiece', label: 'Earpiece' }],
  ['headset', { kind: 'headset', label: 'Wired headset' }],
  ['bluetooth', { kind: 'bluetooth', label: 'Bluetooth' }],
])

export async function joinCall(options: NativeCallOptions): Promise<NativeDuplexCall> {
  const { signal, onError, ...callOptions } = options
  const mode = runtime.initialize()
  if (signal?.aborted) throw new DuplexCallError('connection_failed', 'Call setup was cancelled.')
  const release = await runtime.acquireAudio().catch((error: unknown) => {
    throw toCallError(error)
  })
  let call: DuplexCall | undefined
  let stopState: (() => void) | undefined
  let stopErrors: (() => void) | undefined
  try {
    call = DuplexCall.create({ ...callOptions, audio: 'manual' })
    const leave = call.leave.bind(call)
    let cleanup: Promise<void> | undefined
    const releaseCall = () => (cleanup ??= release())
    const getAudio = () => {
      if (mode === 'external') {
        throw new DuplexCallError(
          'unsupported',
          'Use the external audio owner to change audio routes.',
        )
      }
      return mediaRuntime().AudioSession
    }
    const getAvailableAudioDevices = async () =>
      (await getAudio().getAudioOutputs()).map((id): DuplexAudioDevice => ({
        id,
        ...(audioDevices.get(id) ?? { kind: 'other', label: id }),
      }))
    const setAudioDevice = async (id: string) => {
      if (!(await getAvailableAudioDevices()).some((device) => device.id === id)) {
        throw new DuplexCallError('device_missing', 'This audio route is no longer available.')
      }
      await getAudio().selectAudioOutput(id)
    }
    if (onError !== undefined) stopErrors = call.on('error', onError)
    stopState = call.on('state', (state) => {
      if (state !== 'left') return
      stopState?.()
      stopErrors?.()
      void releaseCall().catch(() => undefined)
    })
    await call.connect(signal)

    return Object.assign(call, {
      connectedAt: Date.now(),
      switchCamera: call.flipCamera.bind(call),
      getAvailableAudioDevices,
      setAudioDevice,
      async setSpeakerEnabled(enabled: boolean) {
        const route =
          Platform.OS === 'ios'
            ? enabled
              ? 'force_speaker'
              : 'default'
            : enabled
              ? 'speaker'
              : 'earpiece'
        await setAudioDevice(route)
      },
      async showAudioRoutePicker() {
        await showSystemAudioRoutes()
      },
      async leave() {
        try {
          await leave()
        } finally {
          await releaseCall()
        }
      },
    })
  } catch (error) {
    stopState?.()
    stopErrors?.()
    await call?.leave().catch(() => undefined)
    await release().catch(() => undefined)
    throw toCallError(error)
  }
}

export function testNetwork(options: PreCallOptions) {
  initializeDuplex()
  return probeNetwork(options)
}
