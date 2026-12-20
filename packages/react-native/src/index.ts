// Must stay first: installs the globals livekit-client needs before any import loads it.
import './polyfills.js'

export {
  DuplexCallError,
  describeQualityProfile,
  listQualityProfiles,
  type CallConnectionStatus,
  type CallDiagnostics as DuplexCallDiagnostics,
  type CallMediaDiagnostics,
  type CallRecoveryOptions,
  type CallTrackDiagnostics,
  type CallState as DuplexCallState,
  type ConnectionQualityLevel as DuplexConnectionQuality,
  type ConnectionHealth,
  type MediaQualityProfile,
  type PreCallOptions,
  type PreCallResult,
} from '@duplex-sdk/client'
export {
  initializeDuplex,
  joinCall,
  showSystemAudioRoutes,
  testNetwork,
  type DuplexAudioDevice,
  type DuplexMediaTrack,
  type DuplexParticipant,
  type NativeCallOptions,
  type NativeDuplexCall as DuplexCall,
} from './native.js'
export type { AudioSessionMode, DuplexInitializationOptions } from './runtime.js'
export { DuplexVideoView, type DuplexVideoViewProps } from './VideoView.js'
export { useCall, useCallState, type UseCallOptions } from './hooks.js'
