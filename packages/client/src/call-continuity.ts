import { decodeTokenPayload, DisconnectReason } from 'livekit-client'
import { DuplexCallError } from './errors.js'
import type { LeftReason } from './call.js'

export interface CallRecoveryOptions {
  /** Milliseconds for native reconnection and fresh-token rejoin combined. Default 60 seconds. */
  deadlineMs?: number
  /** Fresh-token attempts after LiveKit finishes reconnecting. Default 3, maximum 5. */
  maxAttempts?: number
  /** Request a token from your backend. Return null when the call may no longer be resumed. */
  getToken(context: {
    callId: string | null
    room: string
    identity: string
    attempt: number
    signal: AbortSignal
  }): Promise<string | null>
}

export interface CallConnectionStatus {
  callId: string | null
  phase:
    | 'connecting'
    | 'connected'
    | 'degraded'
    | 'reconnecting'
    | 'recovering'
    | 'disconnected'
    | 'ended'
  /** Set for a transport failure or terminal session outcome. */
  reason: LeftReason | null
  /** Whether the SDK is still trying to recover. */
  recoverable: boolean
}

export function joinIdentity(token: string): { room: string; identity: string } {
  try {
    const { sub, video } = decodeTokenPayload(token)
    if (
      typeof sub === 'string' &&
      sub.length > 0 &&
      typeof video?.room === 'string' &&
      video.room &&
      video.roomJoin === true
    ) {
      return { room: video.room, identity: sub }
    }
  } catch {
    // The media server still verifies the signature and grants when connecting.
  }
  throw new DuplexCallError(
    'token_rejected',
    'Recovery requires a token for one room and identity.',
  )
}

export function canRejoin(reason: DisconnectReason | undefined): boolean {
  return (
    reason === undefined ||
    reason === DisconnectReason.UNKNOWN_REASON ||
    reason === DisconnectReason.SERVER_SHUTDOWN ||
    reason === DisconnectReason.STATE_MISMATCH ||
    reason === DisconnectReason.JOIN_FAILURE ||
    reason === DisconnectReason.SIGNAL_CLOSE ||
    reason === DisconnectReason.CONNECTION_TIMEOUT ||
    reason === DisconnectReason.MEDIA_FAILURE
  )
}

export function waitForRetry(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || ms === 0) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
}
