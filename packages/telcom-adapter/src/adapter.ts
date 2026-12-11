import type { DuplexAudioDevice, DuplexCall, NativeCallOptions } from '@duplex-sdk/react-native'
import type {
  CallInvitation,
  OutgoingCallRequest,
  TelcomBackend,
  TelcomCallState,
  TelcomDevice,
  TelcomEvents,
  TelcomSnapshot,
} from './types.js'

type EndReason = 'failed' | 'remoteEnded' | 'unanswered' | 'answeredElsewhere'
export interface NativeEvent {
  id: string
  serverCallId?: string
  /** `metadata.service` of the push that rang this call. */
  service?: string
  requestId?: string
  muted?: boolean
}
export interface NativeEvents {
  incoming(event: NativeEvent): void
  answer(event: NativeEvent): void
  end(event: NativeEvent): void
  mute(event: NativeEvent): void
  audio(
    active: boolean,
    speaker: boolean,
    devices?: DuplexAudioDevice[],
    route?: DuplexAudioDevice | null,
  ): void
  token(value: Omit<TelcomDevice, 'id'> | null): void
  resume(): void
}
export interface NativeDriver {
  initialize(events: NativeEvents): () => void
  currentIncoming(): Promise<NativeEvent | null>
  start(invitation: CallInvitation): Promise<string>
  present(invitation: CallInvitation): Promise<void>
  answer(id: string): Promise<void>
  connect(id: string, requestId?: string): Promise<void>
  failAnswer(id: string, requestId: string): Promise<void>
  end(id: string, reason: EndReason): Promise<void>
  mute(id: string, muted: boolean): Promise<void>
  video(id: string, enabled: boolean): Promise<void>
  speaker(enabled: boolean): void
  showAudioRoutePicker?(): Promise<void>
  registerPush(): Omit<TelcomDevice, 'id'> | null
  join(options: NativeCallOptions): Promise<DuplexCall>
}

interface ActiveCall {
  direction: 'incoming' | 'outgoing'
  abort: AbortController
  invitation?: CallInvitation
  nativeId?: string
  requestId?: string
  media?: DuplexCall
  stop?: () => void
  stopMedia?: () => void
  expiry?: ReturnType<typeof setTimeout>
  joining?: Promise<void>
  answering?: Promise<void>
  camera?: boolean
  muted: boolean
  microphoneWork: Promise<void>
}

const initial: TelcomSnapshot = {
  state: 'idle',
  direction: null,
  invitation: null,
  nativeId: null,
  media: null,
  connectedAt: null,
  audioActive: false,
  speakerEnabled: false,
  audioDevices: [],
  currentAudioDevice: null,
  isMuted: false,
  error: null,
}
const terminal = new Set<TelcomCallState>([
  'ended',
  'failed',
  'cancelled',
  'declined',
  'missed',
  'busy',
])
const transitions: Partial<Record<TelcomCallState, readonly TelcomCallState[]>> = {
  idle: ['outgoing', 'incoming'],
  incoming: ['accepting'],
  outgoing: ['ringing', 'connecting'],
  ringing: ['connecting'],
  accepting: ['connecting'],
  connecting: ['connected', 'reconnecting'],
  connected: ['reconnecting'],
  reconnecting: ['connected'],
}

export function createAdapter(backend: TelcomBackend, native: NativeDriver) {
  let snapshot = initial
  let active: ActiveCall | undefined
  let stopNative: (() => void) | undefined
  let initializing: Promise<void> | undefined
  let finishing: Promise<void> | undefined
  let disposed = false
  let registration: Promise<void> = Promise.resolve()
  let registeredToken: string | undefined
  let registrationEnabled = true
  let reconciling: Promise<void> | undefined
  let tokenVersion = 0
  const incoming = new Map<string, Promise<ActiveCall | undefined>>()
  const retired = new Set<string>()
  const listeners = new Set<() => void>()
  const tokenListeners = new Set<(device: TelcomDevice) => void>()

  function update(changes: Partial<TelcomSnapshot>) {
    snapshot = { ...snapshot, ...changes }
    for (const listener of listeners) listener()
  }

  function move(state: TelcomCallState) {
    if (snapshot.state === state) return
    if (state === 'ending' || terminal.has(state) || transitions[snapshot.state]?.includes(state)) {
      update({ state })
    }
  }

  const live = (call: ActiveCall) => active === call && !call.abort.signal.aborted

  function begin(direction: ActiveCall['direction']) {
    if (active !== undefined || finishing !== undefined)
      throw new Error('A call is already in progress.')
    const call: ActiveCall = {
      direction,
      abort: new AbortController(),
      muted: false,
      microphoneWork: Promise.resolve(),
    }
    active = call
    update({ ...initial, direction, state: direction })
    return call
  }

  function finish(
    call: ActiveCall,
    state: TelcomCallState,
    notify?: () => Promise<void>,
    nativeEnded = false,
  ) {
    if (!live(call)) return finishing ?? Promise.resolve()
    call.abort.abort()
    active = undefined
    const { nativeId, requestId, media, stop, stopMedia, expiry, invitation } = call
    if (invitation !== undefined) {
      retired.add(invitation.id)
      if (retired.size > 128) {
        const oldest = retired.values().next().value
        if (oldest !== undefined) retired.delete(oldest)
      }
    }
    finishing = Promise.resolve()
      .then(async () => {
        const results = await Promise.allSettled([
          Promise.resolve().then(() => {
            stop?.()
            stopMedia?.()
          }),
          media?.leave(),
          nativeEnded || nativeId === undefined
            ? undefined
            : requestId !== undefined && state === 'failed'
              ? native.failAnswer(nativeId, requestId).catch(() => native.end(nativeId, 'failed'))
              : native.end(
                  nativeId,
                  state === 'missed' ? 'unanswered' : state === 'failed' ? 'failed' : 'remoteEnded',
                ),
          Promise.resolve().then(() => notify?.()),
        ])
        if (results.some((result) => result.status === 'rejected')) {
          update({
            error:
              'Call cleanup could not be confirmed. Check the connection and refresh call state.',
          })
        }
      })
      .finally(() => {
        finishing = undefined
        move(state)
      })
    if (expiry !== undefined) clearTimeout(expiry)
    update({ state: 'ending', media: null, audioActive: false })
    return finishing
  }

  function fail(call: ActiveCall, message: string) {
    if (!live(call)) return
    update({ error: message })
    const id = call.invitation?.id
    return finish(call, 'failed', id === undefined ? undefined : () => backend.endCall(id))
  }

  function syncMicrophone(call: ActiveCall) {
    const work = call.microphoneWork.then(async () => {
      if (!live(call) || call.media === undefined) return
      const enabled = snapshot.audioActive && !call.muted
      if (call.media.isMicrophoneOn !== enabled) await call.media.setMicrophone(enabled)
    })
    call.microphoneWork = work.catch(() => undefined)
    return work
  }

  function connect(call: ActiveCall) {
    if (call.joining !== undefined) return call.joining
    const id = call.invitation?.id
    const nativeId = call.nativeId
    if (!live(call) || id === undefined || nativeId === undefined) return Promise.resolve()
    move('connecting')
    call.joining = (async () => {
      const credentials = await backend.getCredentials(id)
      if (!live(call)) return
      const media = await native.join({
        url: credentials.url,
        token: credentials.token,
        microphone: false,
        camera: false,
        signal: call.abort.signal,
      })
      if (!live(call)) {
        await media.leave()
        return
      }
      call.media = media
      call.stopMedia = media.on('state', (state) => {
        if (!live(call)) return
        if (state === 'left') {
          void fail(call, 'The media connection ended.')
        } else if (state === 'reconnecting' || state === 'connected') {
          if (snapshot.connectedAt !== null) move(state)
        }
      })
      // CallKit waits for this acknowledgment before activating audio. Connect
      // the room with capture disabled, then let the native activation event start it.
      await native.connect(nativeId, call.requestId)
      if (!live(call)) return
      delete call.requestId
      update({
        media,
        connectedAt: Date.now(),
        state: media.state === 'reconnecting' ? 'reconnecting' : 'connected',
      })
      await syncMicrophone(call).catch(() =>
        update({ error: 'Microphone access failed. Check system permissions.' }),
      )
      if (live(call) && call.camera === true) {
        await media
          .setCamera(true)
          .catch(() => update({ error: 'Camera access failed. Check system permissions.' }))
      }
    })().catch(() => fail(call, 'Could not connect this call.'))
    return call.joining
  }

  function apply(call: ActiveCall, invitation: CallInvitation) {
    if (!live(call) || call.invitation?.id !== invitation.id) return
    if (call.invitation.state === 'accepted' && invitation.state === 'ringing') return
    call.invitation = invitation
    update({ invitation })
    if (terminal.has(invitation.state)) {
      void finish(call, invitation.state)
    } else if (invitation.state === 'accepted') {
      if (call.expiry !== undefined) clearTimeout(call.expiry)
      if (call.direction === 'outgoing' || call.requestId !== undefined) void connect(call)
      else if (snapshot.state === 'incoming') void finish(call, 'ended')
    }
  }

  function watch(call: ActiveCall, invitation: CallInvitation) {
    call.invitation = invitation
    update({ invitation })
    if (terminal.has(invitation.state)) {
      apply(call, invitation)
      return
    }
    if (invitation.state === 'ringing') {
      const remaining = Date.parse(invitation.expiresAt) - Date.now()
      call.expiry = setTimeout(
        () => {
          if (live(call) && call.invitation?.state === 'ringing') void finish(call, 'missed')
        },
        Number.isFinite(remaining) ? Math.max(0, remaining) : 0,
      )
    }
    const stop = backend.subscribeToCall(invitation.id, (next) => apply(call, next))
    if (live(call)) call.stop = stop
    else stop()
  }

  function recover(event: NativeEvent): Promise<ActiveCall | undefined> {
    const { id, serverCallId } = event
    if (active?.nativeId === id) return Promise.resolve(active)
    if (serverCallId === undefined) return Promise.resolve(undefined)
    const pending = incoming.get(id)
    if (pending !== undefined) return pending
    const recovered = Promise.resolve()
      .then(async () => {
        const invitation =
          event.service === undefined
            ? await backend.getCall(serverCallId)
            : await backend.getCall(serverCallId, { service: event.service })
        if (active?.nativeId === id) return active
        if (
          disposed ||
          active !== undefined ||
          finishing !== undefined ||
          retired.has(serverCallId) ||
          invitation.id !== serverCallId ||
          invitation.state !== 'ringing' ||
          !(Date.parse(invitation.expiresAt) > Date.now())
        ) {
          await native.end(id, invitation.state === 'accepted' ? 'answeredElsewhere' : 'unanswered')
          return undefined
        }
        const call = begin('incoming')
        call.nativeId = id
        update({ nativeId: id })
        watch(call, invitation)
        return call
      })
      .catch(async () => {
        await native.end(id, 'failed').catch(() => undefined)
        return undefined
      })
      .finally(() => incoming.delete(id))
    incoming.set(id, recovered)
    return recovered
  }

  async function answerNative(event: NativeEvent) {
    const call = await recover(event)
    if (
      call === undefined ||
      !live(call) ||
      call.direction !== 'incoming' ||
      call.requestId !== undefined ||
      call.joining !== undefined
    )
      return
    const id = call.invitation?.id
    if (event.requestId === undefined || id === undefined) return
    call.requestId = event.requestId
    move('accepting')
    try {
      const invitation = await backend.acceptCall(id)
      if (!live(call)) return
      if (invitation.state !== 'accepted' || invitation.id !== id)
        throw new Error('Invalid answer response.')
      apply(call, invitation)
      await call.joining
    } catch {
      await fail(call, 'The call could not be answered.')
    }
  }

  async function endNative(event: NativeEvent) {
    const call = active?.nativeId === event.id ? active : await recover(event)
    if (call === undefined || !live(call)) return
    const id = call.invitation?.id
    const ringing = call.invitation?.state === 'ringing' && snapshot.state !== 'accepting'
    const state = ringing ? (call.direction === 'incoming' ? 'declined' : 'cancelled') : 'ended'
    await finish(
      call,
      state,
      id === undefined
        ? undefined
        : () =>
            state === 'declined'
              ? backend.declineCall(id)
              : state === 'cancelled'
                ? backend.cancelCall(id)
                : backend.endCall(id),
      true,
    )
  }

  function tokenChanged(token: Omit<TelcomDevice, 'id'> | null) {
    const { deviceId, registerDevice, unregisterDevice } = backend
    if (disposed || !registrationEnabled || deviceId === undefined) return
    const version = ++tokenVersion
    registration = registration
      .catch(() => undefined)
      .then(async () => {
        if (disposed || tokenVersion !== version) return
        if (token === null) {
          await unregisterDevice?.(deviceId)
          registeredToken = undefined
          return
        }
        const key = `${token.type}:${token.token}`
        if (key === registeredToken) return
        const device = { id: deviceId, ...token }
        await registerDevice?.(device)
        registeredToken = key
        for (const listener of tokenListeners) listener(device)
      })
      .catch(() => {
        if (!disposed) update({ error: 'Could not register this device for incoming calls.' })
      })
  }

  function reconcile() {
    return (reconciling ??= reconcileCurrent().finally(() => {
      reconciling = undefined
    }))
  }

  async function reconcileCurrent() {
    const call = active
    const id = call?.invitation?.id
    if (call !== undefined && id !== undefined) apply(call, await backend.getCall(id))
    else if (active === undefined && finishing === undefined && !disposed) {
      const current = await native.currentIncoming()
      if (current !== null) await recover(current)
      else if (backend.getIncomingCall !== undefined) {
        const invitation = await backend.getIncomingCall()
        if (
          invitation?.state === 'ringing' &&
          !retired.has(invitation.id) &&
          Date.parse(invitation.expiresAt) > Date.now() &&
          active === undefined &&
          !disposed
        ) {
          await native.present(invitation)
        }
      }
    }
  }

  function refreshPush() {
    if (backend.enableVoIPPush === true && registrationEnabled) {
      const token = native.registerPush()
      if (token !== null) tokenChanged(token)
    }
  }

  function initialize(): Promise<void> {
    if (disposed) return Promise.reject(new Error('The calling adapter has been disposed.'))
    return (initializing ??= Promise.resolve()
      .then(async () => {
        if (disposed) return
        stopNative = native.initialize({
          incoming: (event) => {
            void recover(event)
          },
          answer: (event) => {
            void answerNative(event)
          },
          end: (event) => {
            void endNative(event)
          },
          mute(event) {
            const call = active
            if (call === undefined || call.nativeId !== event.id || event.muted === undefined)
              return
            call.muted = event.muted
            update({ isMuted: event.muted })
            void syncMicrophone(call).catch(() =>
              update({ error: 'Could not change microphone state.' }),
            )
          },
          audio(audioActive, speakerEnabled, audioDevices = [], currentAudioDevice = null) {
            if (active === undefined) return
            update({ audioActive, speakerEnabled, audioDevices, currentAudioDevice })
            void syncMicrophone(active).catch(() =>
              update({ error: 'Could not change microphone state.' }),
            )
          },
          token: tokenChanged,
          resume() {
            refreshPush()
            void reconcile().catch(() => update({ error: 'Could not refresh the current call.' }))
          },
        })
        refreshPush()
        await reconcile().catch(() => update({ error: 'Could not refresh the current call.' }))
      })
      .catch((error: unknown) => {
        stopNative?.()
        stopNative = undefined
        initializing = undefined
        throw error
      }))
  }

  async function startCall(request: OutgoingCallRequest) {
    await initialize()
    if (disposed) throw new Error('The calling adapter has been disposed.')
    const call = begin('outgoing')
    try {
      const invitation = await backend.createCall(request)
      if (!live(call)) {
        if (invitation.state === 'ringing') await backend.cancelCall(invitation.id)
        if (invitation.state === 'accepted') await backend.endCall(invitation.id)
        return
      }
      watch(call, invitation)
      if (!live(call)) return
      const nativeId = await native.start(invitation)
      if (!live(call)) {
        await native.end(nativeId, 'remoteEnded')
        return
      }
      call.nativeId = nativeId
      call.camera = invitation.type === 'video'
      update({ nativeId })
      if (call.invitation?.state === 'accepted') await connect(call)
      else move('ringing')
    } catch (error) {
      await fail(call, 'Could not start the call.')
      throw error
    }
  }

  function end() {
    const call = active
    if (call === undefined) return finishing ?? Promise.resolve()
    const id = call.invitation?.id
    const ringing = call.invitation?.state === 'ringing' && snapshot.state !== 'accepting'
    const state =
      ringing || id === undefined
        ? call.direction === 'incoming'
          ? 'declined'
          : 'cancelled'
        : 'ended'
    return finish(
      call,
      state,
      id === undefined
        ? undefined
        : () =>
            state === 'declined'
              ? backend.declineCall(id)
              : state === 'cancelled'
                ? backend.cancelCall(id)
                : backend.endCall(id),
    )
  }

  async function setMuted(muted: boolean) {
    const call = active
    if (call === undefined || call.nativeId === undefined) return
    await native.mute(call.nativeId, muted)
    if (!live(call)) return
    call.muted = muted
    update({ isMuted: muted })
    await syncMicrophone(call)
  }

  function on<K extends keyof TelcomEvents>(name: K, listener: (value: TelcomEvents[K]) => void) {
    let previous = snapshot
    const onSnapshot = () => {
      const next = snapshot
      const stateChanged = next.state !== previous.state
      const newInvitation = next.invitation?.id !== previous.invitation?.id
      const values: Partial<TelcomEvents> = {
        ...(stateChanged ? { stateChanged: next } : {}),
        ...(next.invitation !== null && newInvitation && next.direction === 'incoming'
          ? { incomingCall: next.invitation }
          : {}),
        ...(next.invitation !== null && newInvitation && next.direction === 'outgoing'
          ? { outgoingCall: next.invitation }
          : {}),
        ...(next.connectedAt !== null && previous.connectedAt === null
          ? { callConnected: next }
          : {}),
        ...(stateChanged && terminal.has(next.state) ? { callEnded: next } : {}),
        ...(stateChanged && next.state === 'missed' && next.invitation !== null
          ? { missedCall: next.invitation }
          : {}),
        ...(next.currentAudioDevice?.id !== previous.currentAudioDevice?.id
          ? { audioDeviceChanged: next.currentAudioDevice }
          : {}),
        ...(next.error !== null && next.error !== previous.error ? { error: next.error } : {}),
      }
      previous = next
      const value = values[name]
      if (value !== undefined) listener(value)
    }
    const onToken = (notificationToken: TelcomDevice) => {
      const values: Partial<TelcomEvents> = { notificationToken }
      const value = values[name]
      if (value !== undefined) listener(value)
    }
    listeners.add(onSnapshot)
    tokenListeners.add(onToken)
    return () => {
      listeners.delete(onSnapshot)
      tokenListeners.delete(onToken)
    }
  }

  return {
    initialize,
    startCall,
    reconcile,
    setMuted,
    on,
    getSnapshot: () => snapshot,
    getActiveCall: () => (active === undefined ? null : snapshot),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    onNotificationToken(listener: (device: TelcomDevice) => void) {
      tokenListeners.add(listener)
      return () => {
        tokenListeners.delete(listener)
      }
    },
    answer(options?: { camera?: boolean }) {
      const call = active
      if (call?.nativeId === undefined || snapshot.state !== 'incoming') return Promise.resolve()
      call.camera = options?.camera ?? false
      const id = call.nativeId
      return (call.answering ??= native.answer(id).finally(() => {
        delete call.answering
      }))
    },
    decline: end,
    cancel: end,
    hangUp: end,
    toggleMute: () => setMuted(!snapshot.isMuted),
    setSpeakerEnabled(enabled: boolean) {
      if (active !== undefined) native.speaker(enabled)
    },
    toggleSpeaker() {
      if (active !== undefined) native.speaker(!snapshot.speakerEnabled)
    },
    getAvailableAudioDevices: () => snapshot.audioDevices,
    async showAudioRoutePicker() {
      if (active !== undefined) await native.showAudioRoutePicker?.()
    },
    async toggleCamera() {
      const call = active
      if (call?.media === undefined || call.nativeId === undefined) return
      await call.media.setCamera(!call.media.isCameraOn)
      if (live(call)) await native.video(call.nativeId, call.media.isCameraOn)
    },
    async switchCamera() {
      await active?.media?.switchCamera()
    },
    async unregisterDevice() {
      registrationEnabled = false
      tokenVersion += 1
      await registration
      if (backend.deviceId !== undefined) await backend.unregisterDevice?.(backend.deviceId)
      registeredToken = undefined
    },
    async dispose() {
      if (disposed) return
      disposed = true
      stopNative?.()
      await end()
      listeners.clear()
      tokenListeners.clear()
    },
  }
}

export type TelcomAdapter = ReturnType<typeof createAdapter>
