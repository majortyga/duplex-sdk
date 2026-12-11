import type { DuplexAudioDevice, DuplexCall } from '@duplex-sdk/react-native'

export type CallType = 'audio' | 'video'
export type InvitationState =
  'ringing' | 'accepted' | 'declined' | 'cancelled' | 'missed' | 'busy' | 'ended' | 'failed'
export type TelcomCallState =
  | 'idle'
  | 'incoming'
  | 'outgoing'
  | InvitationState
  | 'accepting'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'ending'

export interface CallContact {
  id: string
  displayName: string
}
export interface CallInvitation {
  id: string
  roomId?: string
  eventId: string
  caller: CallContact
  recipient: CallContact
  type: CallType
  state: InvitationState
  expiresAt: string
  startedAt: string
  /** The product that owns the call (for example `duplex` or `frontdesk`). */
  service?: string
}
export interface OutgoingCallRequest {
  recipientId: string
  type: CallType
  requestId?: string
  /** Which product's backend places the call. Used by a service router. */
  service?: string
}
/** What the adapter already knows about a call when it asks a backend for it. */
export interface CallHint {
  /** The `metadata.service` the incoming-call push carried. */
  service?: string
}
export interface CallCredentials {
  url: string
  token: string
  roomId?: string
  identity?: string
}
export type NotificationTransport = 'APNS_VOIP' | 'FCM'
export interface TelcomDevice {
  id: string
  type: NotificationTransport
  token: string
}

export interface TelcomBackend {
  createCall(request: OutgoingCallRequest): Promise<CallInvitation>
  getCall(id: string, hint?: CallHint): Promise<CallInvitation>
  acceptCall(id: string): Promise<CallInvitation>
  getCredentials(id: string): Promise<CallCredentials>
  declineCall(id: string): Promise<void>
  cancelCall(id: string): Promise<void>
  endCall(id: string): Promise<void>
  subscribeToCall(id: string, listener: (invitation: CallInvitation) => void): () => void
  getIncomingCall?(): Promise<CallInvitation | null>
  deviceId?: string
  registerDevice?(device: TelcomDevice): Promise<void>
  unregisterDevice?(id: string): Promise<void>
  enableVoIPPush?: boolean
}

export interface TelcomSnapshot {
  state: TelcomCallState
  direction: 'incoming' | 'outgoing' | null
  invitation: CallInvitation | null
  nativeId: string | null
  media: DuplexCall | null
  connectedAt: number | null
  audioActive: boolean
  speakerEnabled: boolean
  audioDevices: readonly DuplexAudioDevice[]
  currentAudioDevice: DuplexAudioDevice | null
  isMuted: boolean
  error: string | null
}

export interface TelcomEvents {
  stateChanged: TelcomSnapshot
  incomingCall: CallInvitation
  outgoingCall: CallInvitation
  callConnected: TelcomSnapshot
  callEnded: TelcomSnapshot
  missedCall: CallInvitation
  notificationToken: TelcomDevice
  audioDeviceChanged: DuplexAudioDevice | null
  error: string
}
