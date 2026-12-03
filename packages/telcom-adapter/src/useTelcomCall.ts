import { useSyncExternalStore } from 'react'
import { useCallState } from '@duplex-sdk/react-native'
import type { TelcomAdapter } from './adapter.js'

export function useTelcomCall(adapter: TelcomAdapter) {
  const snapshot = useSyncExternalStore(adapter.subscribe, adapter.getSnapshot, adapter.getSnapshot)
  const media = useCallState(snapshot.media)
  return {
    ...media,
    ...snapshot,
    caller: snapshot.invitation?.caller ?? null,
    recipient: snapshot.invitation?.recipient ?? null,
    answer: adapter.answer,
    decline: adapter.decline,
    hangUp: adapter.hangUp,
    toggleMute: adapter.toggleMute,
    toggleSpeaker: adapter.toggleSpeaker,
    showAudioRoutePicker: adapter.showAudioRoutePicker,
    toggleCamera: adapter.toggleCamera,
    switchCamera: adapter.switchCamera,
  }
}
