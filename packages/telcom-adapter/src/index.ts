import {
  initializeDuplex,
  joinCall,
  showSystemAudioRoutes,
  type DuplexAudioDevice,
} from '@duplex-sdk/react-native'
import type * as NativeTelecom from '@duplex-sdk/expo-callkit-telecom'
import { AppState } from 'react-native'
import { createAdapter, type NativeDriver } from './adapter.js'
import type { TelcomBackend } from './types.js'

export type * from './types.js'
export { createServiceRouter, type ServiceRouterOptions } from './router.js'
export type { TelcomAdapter } from './adapter.js'
export { useTelcomCall } from './useTelcomCall.js'

function calls(): typeof NativeTelecom {
  // Metro resolves this native dependency when the adapter is initialized.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@duplex-sdk/expo-callkit-telecom')
}

function audioDevice(port: { uid: string; portName: string; portType: string }): DuplexAudioDevice {
  const { uid, portName, portType } = port
  const kind = portType.startsWith('bluetooth')
    ? 'bluetooth'
    : portType === 'builtInSpeaker'
      ? 'speaker'
      : portType === 'builtInReceiver'
        ? 'earpiece'
        : portType === 'headphones'
          ? 'headset'
          : 'other'
  return { id: uid, label: portName, kind }
}

export function createTelcomAdapter(backend: TelcomBackend) {
  let refreshAudio: (() => void) | undefined
  const driver: NativeDriver = {
    initialize(events) {
      initializeDuplex({ audioSession: 'external' })
      const telecom = calls()
      refreshAudio = () => {
        const audio = telecom.getAudioSession()
        const route = audio.currentRoute.outputs[0]
        events.audio(
          audio.isActive,
          audio.currentRoute.outputs.some((port) => port.portType === 'builtInSpeaker'),
          (audio.availableRoutes ?? audio.currentRoute.outputs).map(audioDevice),
          route === undefined ? null : audioDevice(route),
        )
      }
      const subscriptions = [
        telecom.addIncomingCallReportedListener((event) => {
          void driver
            .currentIncoming()
            .then((current) => {
              if (current?.id === event.id) events.incoming(current)
            })
            .catch(() => undefined)
        }),
        telecom.addCallAnsweredListener((event) => {
          void driver
            .currentIncoming()
            .then((current) => {
              events.answer({
                ...(current?.id === event.id ? current : { id: event.id }),
                requestId: event.requestId,
              })
            })
            .catch(() => {
              void telecom
                .failIncomingCallConnected(event.id, event.requestId)
                .catch(() => undefined)
            })
        }),
        telecom.addCallEndedListener((event) => {
          const serverCallId = event.session.incomingCallEvent?.serverCallId
          events.end({ id: event.id, ...(serverCallId === undefined ? {} : { serverCallId }) })
        }),
        telecom.addReportedCallEndedListener(() => events.resume()),
        telecom.addSetMutedActionListener((event) =>
          events.mute({ id: event.id, muted: event.isMuted }),
        ),
        telecom.addAudioSessionActivatedListener(refreshAudio),
        telecom.addAudioSessionDeactivatedListener(refreshAudio),
        telecom.addAudioRouteChangedListener(refreshAudio),
        telecom.addVoIPPushTokenUpdatedListener((event) => {
          events.token(event.token === undefined ? null : { type: event.type, token: event.token })
        }),
        AppState.addEventListener('change', (state) => {
          if (state === 'active') events.resume()
        }),
      ]
      return () => {
        subscriptions.forEach((subscription) => subscription.remove())
        refreshAudio = undefined
      }
    },
    async currentIncoming() {
      const session = await calls().getActiveCallSession()
      const serverCallId = session?.incomingCallEvent?.serverCallId
      const service = session?.incomingCallEvent?.metadata?.['service']
      return session !== null && serverCallId !== undefined
        ? {
            id: session.id,
            serverCallId,
            ...(typeof service === 'string' ? { service } : {}),
          }
        : null
    },
    start(invitation) {
      return calls().startOutgoingCall(invitation.recipient, {
        hasVideo: invitation.type === 'video',
        supportsHolding: false,
        supportsDTMF: false,
      })
    },
    present(invitation) {
      return calls().reportIncomingCall({
        eventId: invitation.eventId,
        serverCallId: invitation.id,
        caller: invitation.caller,
        hasVideo: invitation.type === 'video',
        supportsHolding: false,
        supportsDTMF: false,
        startedAt: invitation.startedAt,
      })
    },
    answer: (id) => calls().answerCall(id),
    async connect(id, requestId) {
      if (requestId === undefined) await calls().reportOutgoingCallConnected(id)
      else await calls().fulfillIncomingCallConnected(requestId)
      refreshAudio?.()
    },
    failAnswer: (id, requestId) => calls().failIncomingCallConnected(id, requestId),
    end: (id, reason) => calls().reportCallEnded(id, reason),
    mute: (id, muted) => calls().setMuted(id, muted),
    video: (id, enabled) => calls().reportVideo(id, enabled),
    speaker: (enabled) => calls().setAudioSessionPortOverride(enabled),
    showAudioRoutePicker: showSystemAudioRoutes,
    registerPush() {
      calls().registerVoIPPush()
      return calls().getVoIPPushToken()
    },
    join: joinCall,
  }
  return createAdapter(backend, driver)
}
