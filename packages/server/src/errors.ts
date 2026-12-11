/**
 * Errors, as the API actually returns them.
 *
 * Every failure response is `application/problem+json` (RFC 9457) carrying a
 * stable `code`. That code is the contract - HTTP status alone cannot tell
 * "this room name is taken" apart from "this idempotency key was reused", and
 * both are 409. So the code is what you branch on.
 *
 * The list below is checked against the API's own list by a test, so it cannot
 * drift: a code the API emits is a code you can name here.
 */

export const DUPLEX_ERROR_CODES = [
  'missing_api_key',
  'invalid_api_key',
  'project_suspended',
  'room_not_found',
  'room_name_conflict',
  'room_ended',
  'participant_not_found',
  'identity_in_use',
  'token_ttl_too_long',
  'validation_failed',
  'idempotency_key_reused',
  'idempotency_request_in_flight',
  'rate_limit_exceeded',
  'quota_exceeded',
  'media_server_error',
  'webhook_signature_invalid',
  'recording_not_found',
  'recording_already_active',
  'recording_not_active',
  'recording_not_ready',
  'recording_still_active',
  'recording_deleted',
  'storage_not_configured',
  'storage_misconfigured',
  'webhook_endpoint_not_found',
  'webhook_delivery_not_found',
  'invalid_credentials',
  'session_required',
  'project_not_found',
  'api_key_not_found',
  'email_in_use',
  'weak_password',
  'forbidden',
  'insufficient_balance',
  'spend_limit_reached',
  'project_limit_reached',
  'google_sign_in_failed',
  'google_not_configured',
  'reset_token_invalid',
  'payments_not_configured',
  'payment_not_found',
  'payment_provider_error',
  'invalid_amount',
  'email_not_configured',
  'mobile_app_not_found',
  'mobile_app_exists',
  'push_credential_not_found',
  'push_credential_invalid',
  'push_credential_revoked',
  'push_not_configured',
  'device_not_found',
  'device_token_conflict',
  'call_not_found',
  'call_busy',
  'call_state_conflict',
  'device_not_allowed',
  'internal_error',
] as const

export type DuplexErrorCode = (typeof DUPLEX_ERROR_CODES)[number]

export interface ProblemDetails {
  type?: string
  title?: string
  status?: number
  detail?: string
  code?: string
  request_id?: string
  errors?: Array<{ path: string; message: string }>
}

/**
 * 5xx codes that retrying the identical request cannot fix. Retrying a
 * missing bucket three times only delays the advice the caller needs.
 */
const NOT_RETRYABLE = new Set<string>(['storage_not_configured'])

/** Not 5xx, but transient: the first attempt is still running. */
const RETRYABLE = new Set<string>(['idempotency_request_in_flight', 'rate_limit_exceeded'])

export class DuplexError extends Error {
  /**
   * The stable machine-readable code. Branch on this, never on the message.
   * Typed as `DuplexErrorCode | (string & {})` so a code added to the API
   * after this SDK was published still arrives intact.
   */
  readonly code: DuplexErrorCode | (string & {})
  readonly status: number
  /** Quote this to support - it identifies the exact request in our logs. */
  readonly requestId: string | null
  /** Present on `validation_failed`: which fields, and why. */
  readonly issues: Array<{ path: string; message: string }>
  /** Seconds the API asked us to wait, from `Retry-After`. */
  readonly retryAfterSeconds: number | null

  constructor(problem: ProblemDetails, status: number, retryAfterSeconds: number | null = null) {
    super(problem.detail ?? problem.title ?? `The request failed with status ${status}.`)
    this.name = 'DuplexError'
    this.code = problem.code ?? 'internal_error'
    this.status = problem.status ?? status
    this.requestId = problem.request_id ?? null
    this.issues = problem.errors ?? []
    this.retryAfterSeconds = retryAfterSeconds
  }

  /**
   * Whether trying the same request again could succeed.
   *
   * Writes are safe to retry because the SDK sends an idempotency key: a retry
   * with one replays the original response instead of creating a second room.
   */
  get retryable(): boolean {
    if (NOT_RETRYABLE.has(this.code)) return false
    if (RETRYABLE.has(this.code)) return true
    return this.status === 429 || this.status >= 500
  }
}

/** The request never reached us - DNS, TLS, timeout, socket reset. */
export class DuplexConnectionError extends Error {
  constructor(
    message: string,
    override readonly cause?: unknown,
  ) {
    super(message)
    this.name = 'DuplexConnectionError'
  }
}
