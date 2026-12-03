/**
 * One error type, with a code you can branch on.
 *
 * The underlying transport throws a dozen different classes with names that
 * describe its own internals. A developer using Duplex should only have to
 * handle the handful of things that can actually go wrong on a call, in
 * vocabulary that matches the API they called to get the token.
 */

export type CallErrorCode =
  /** The token expired, was for another room, or was never valid. Mint a new one. */
  | 'token_rejected'
  /** The person, the browser, or the OS refused camera or microphone access. */
  | 'device_denied'
  /** No camera or microphone to open. */
  | 'device_missing'
  /** The network would not carry the call. Usually a firewall or a dead link. */
  | 'connection_failed'
  /**
   * This runtime has no WebRTC. Use `@duplex-sdk/react-native` in a native build.
   */
  | 'unsupported'

export class DuplexCallError extends Error {
  constructor(
    readonly code: CallErrorCode,
    message: string,
    override readonly cause?: unknown,
  ) {
    super(message)
    this.name = 'DuplexCallError'
  }
}

const DENIED =
  'Camera or microphone permission was refused. Ask the person to allow access, then try again.'

/**
 * A named DOM-style error, without touching `DOMException`.
 *
 * `DOMException` does not exist on React Native — `instanceof DOMException`
 * there throws a ReferenceError and turns a refused microphone into a crash.
 * Reading `name` works on every runtime, and react-native-webrtc's permission
 * errors carry the same names the browser uses.
 */
function errorName(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    const { name } = error
    return typeof name === 'string' ? name : null
  }
  return null
}

/** livekit's ConnectionError carries a numeric `reason`; 0 is NotAllowed. */
function connectionReason(error: unknown): number | null {
  if (
    typeof error === 'object' &&
    error !== null &&
    errorName(error) === 'ConnectionError' &&
    'reason' in error &&
    typeof error.reason === 'number'
  ) {
    return error.reason
  }
  return null
}

/**
 * Maps a transport failure onto our codes.
 *
 * Prefers structured signals (error names, reason codes) and falls back to
 * message text only where the transport gives nothing better. The alternative
 * — re-exporting the transport's error classes — would put its names in your
 * `catch` blocks and make them part of our public contract forever.
 */
export function toCallError(error: unknown): DuplexCallError {
  if (error instanceof DuplexCallError) {
    return error
  }

  const name = errorName(error)
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return new DuplexCallError('device_denied', DENIED, error)
  }
  if (
    name === 'NotFoundError' ||
    name === 'OverconstrainedError' ||
    name === 'DevicesNotFoundError'
  ) {
    return new DuplexCallError(
      'device_missing',
      'No camera or microphone is available on this device.',
      error,
    )
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return new DuplexCallError(
      'device_missing',
      'The camera or microphone is in use by another app. Close it and try again.',
      error,
    )
  }

  // NotAllowed from the signal server: a bad or expired token, or a room the
  // token does not open.
  if (connectionReason(error) === 0) {
    return new DuplexCallError(
      'token_rejected',
      'This token was rejected. Tokens open one room and expire — mint a fresh one from your server.',
      error,
    )
  }

  const message = error instanceof Error ? error.message : String(error)
  const lower = message.toLowerCase()

  if (lower.includes('permission') || lower.includes('denied')) {
    return new DuplexCallError('device_denied', DENIED, error)
  }
  if (lower.includes('token') || lower.includes('unauthorized') || lower.includes('401')) {
    return new DuplexCallError(
      'token_rejected',
      'This token was rejected. Tokens open one room and expire — mint a fresh one from your server.',
      error,
    )
  }

  return new DuplexCallError(
    'connection_failed',
    'Could not connect the call. Check the network and try again.',
    error,
  )
}
