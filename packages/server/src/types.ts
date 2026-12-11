/**
 * The wire shapes, exactly as the API sends them.
 *
 * Field names stay snake_case rather than being camelised on the way in. A
 * developer reading our reference and a developer reading their own code should
 * be looking at the same identifiers - a mapping layer means every field has
 * two names and you have to know which context you are in.
 *
 * Money and quantities are strings. `numeric(18,6)` does not survive a JS
 * number, and a billing figure that is wrong in the last place is worse than
 * one you have to parse deliberately. Amounts are minor units - kobo, not naira.
 *
 * The enum unions here are checked against the API's own by a test.
 */

export const ROOM_STATUSES = ['active', 'ended'] as const
export const PARTICIPANT_ROLES = ['subscriber', 'publisher', 'moderator'] as const
export const RECORDING_STATUSES = ['starting', 'active', 'completed', 'failed', 'aborted'] as const
export const RECORDING_FORMATS = ['m4a', 'ogg', 'mp3'] as const
export const RECORDING_QUALITIES = ['voice', 'standard', 'high', 'studio'] as const
export const STORAGE_TARGETS = ['platform', 'external'] as const
export const USAGE_UNITS = [
  'audio_participant_minutes',
  'video_participant_minutes',
  'recording_minutes',
  'egress_gb',
] as const
export const WEBHOOK_ENDPOINT_STATUSES = [
  'enabled',
  'disabled_by_user',
  'disabled_by_system',
] as const
export const DELIVERY_STATUSES = ['pending', 'delivering', 'succeeded', 'failed'] as const

export type RoomStatus = (typeof ROOM_STATUSES)[number]
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number]
export type RecordingStatus = (typeof RECORDING_STATUSES)[number]
/**
 * `m4a` (AAC) plays everywhere including iOS and Android - the default.
 * `ogg` (Opus) is smallest at a given quality. `mp3` for legacy pipelines.
 */
export type RecordingFormat = (typeof RECORDING_FORMATS)[number]
/** `voice` 32 kbps · `standard` 64 kbps · `high` 128 kbps · `studio` 192 kbps. */
export type RecordingQuality = (typeof RECORDING_QUALITIES)[number]
export type StorageTarget = (typeof STORAGE_TARGETS)[number]
export type UsageUnit = (typeof USAGE_UNITS)[number]
export type WebhookEndpointStatus = (typeof WEBHOOK_ENDPOINT_STATUSES)[number]
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number]

/** Audio recording options. Every field falls back to the project's defaults. */
export interface RecordingOptions {
  format?: RecordingFormat
  quality?: RecordingQuality
  /** 16–320. Overrides the preset. */
  bitrate_kbps?: number
  sample_rate_hz?: 44100 | 48000
}

export interface Room {
  id: string
  object: 'room'
  name: string
  status: RoomStatus
  max_participants: number
  empty_timeout_s: number
  metadata: Record<string, unknown>
  num_participants: number
  /** True when the room was created with `record: true`. */
  auto_record: boolean
  /** The audio options an armed room will record with. */
  auto_record_options: RecordingOptions | null
  created_at: string
  ended_at: string | null
}

export interface Participant {
  object: 'participant'
  identity: string
  name: string | null
  joined_at: string
  published_audio: boolean
  published_video: boolean
}

export interface Token {
  object: 'token'
  /** Hand this to the browser or app. Never send an API key there. */
  token: string
  url: string
  room_id: string
  identity: string
  role: ParticipantRole
  /** Whether this token lets the person share their screen. */
  screen_share: boolean
  expires_at: string
}

export interface Recording {
  id: string
  object: 'recording'
  room_id: string
  status: RecordingStatus
  format: RecordingFormat
  quality: RecordingQuality
  bitrate_kbps: number
  sample_rate_hz: number
  /** `external` when the file went straight to your own bucket. */
  storage_target: StorageTarget
  bucket: string
  storage_key: string | null
  duration_s: number | null
  size_bytes: string | null
  error: string | null
  started_at: string | null
  ended_at: string | null
  created_at: string
  /** Set once the file is permanently gone. The record itself is kept. */
  deleted_at: string | null
  /** `customer`: deleted by you. `retention`: aged out of our storage by the platform's policy. */
  deleted_by: 'customer' | 'retention' | null
}

export interface RecordingDownload {
  object: 'recording_download'
  id: string
  /** Signed and short-lived. Anyone holding it can fetch the file until it expires. */
  url: string
  expires_at: string
}

export interface S3Connection {
  bucket: string
  region: string
  endpoint: string
  public_endpoint: string
  access_key: string
  secret_key_set: boolean
  /** The last four characters only. The secret is never returned. */
  secret_key_hint: string | null
  force_path_style: boolean
  path_prefix: string
}

export interface StorageConfig {
  object: 'storage_config'
  mode: StorageTarget
  s3: S3Connection | null
  defaults: {
    format: RecordingFormat
    quality: RecordingQuality
    bitrate_kbps: number | null
    sample_rate_hz: number | null
  }
  /** Whether the deployment offers platform storage for `mode: 'platform'`. */
  platform_available: boolean
  verified_at: string | null
  last_error: string | null
  updated_at: string | null
}

export interface StorageTest {
  object: 'storage_test'
  ok: boolean
  target: StorageTarget
  bucket: string
  latency_ms: number
  /** Why the bucket refused, in plain terms. Null when `ok`. */
  error: string | null
}

export interface UsageLine {
  object: 'usage_line'
  day: string
  unit: UsageUnit
  quantity: string
  currency: string | null
  unit_amount_minor: string | null
  amount_minor: string | null
}

export interface UsageSummary {
  object: 'usage_summary'
  start_date: string
  end_date: string
  currency: string
  data: UsageLine[]
  totals: Array<{ unit: UsageUnit; quantity: string; amount_minor: string | null }>
  total_amount_minor: string
}

export interface WebhookEndpoint {
  id: string
  object: 'webhook_endpoint'
  url: string
  enabled_events: string[]
  status: WebhookEndpointStatus
  description: string | null
  created_at: string
  /** Returned once, when the endpoint is created. Store it; we cannot show it again. */
  secret?: string
}

export interface WebhookDelivery {
  id: string
  object: 'webhook_delivery'
  endpoint_id: string
  event_type: string
  status: DeliveryStatus
  attempt_count: number
  response_status: number | null
  error_message: string | null
  next_retry_at: string | null
  delivered_at: string | null
  created_at: string
}

export interface List<T> {
  object: 'list'
  data: T[]
  has_more: boolean
  /** Pass as `starting_after` to fetch the next page. Null on the last one. */
  next_cursor: string | null
}

export interface Deleted {
  id: string
  object: string
  deleted: true
}

// ── request shapes ───────────────────────────────────────────────────────────

export interface CreateRoomParams {
  /** Unique among *active* rooms in your project. Reusable once a room ends. */
  name: string
  /** 1–16. Receive-only viewers do not count against it. */
  max_participants?: number
  /** Seconds a room survives with nobody in it. 0–86400. */
  empty_timeout_s?: number
  /** Anything you want back on the room and on webhooks. Max 4 KB serialised. */
  metadata?: Record<string, unknown>
  /**
   * Record the call's audio automatically.
   *
   * Arms the room rather than starting at once - a recorder cannot join an
   * empty room, so it begins when the first participant publishes. Billed per
   * minute on top of participant-minutes, so it is off unless you ask.
   */
  record?: boolean
  /** Audio options for the automatic recording. */
  recording?: RecordingOptions
}

export interface ListRoomsParams {
  limit?: number
  starting_after?: string
  status?: RoomStatus
  /** Exact match. Resolves your own name back to a room id. */
  name?: string
}

export interface CreateTokenParams {
  room_id: string
  /** Your id for this person. Appears on webhooks and in usage. */
  identity: string
  name?: string
  /** Defaults to `publisher`. Grants are derived server-side and cannot be widened. */
  role?: ParticipantRole
  /**
   * Let this person share their screen. Defaults to `true` for publishers and
   * moderators; set `false` for someone who should only use a camera and
   * microphone. Has no effect on a `subscriber`, who cannot publish anything.
   */
  screen_share?: boolean
  /** 30–3600. Defaults to 600. Short is the point. */
  ttl_seconds?: number
}

export interface ListRecordingsParams {
  limit?: number
  starting_after?: string
  status?: RecordingStatus
  room_id?: string
}

export interface DownloadUrlParams {
  /** 30–604800. Default 900. */
  expires_in_seconds?: number
  /** A save-as link rather than one that plays in place. Default false. */
  download?: boolean
}

export interface S3ConnectionParams {
  bucket: string
  region?: string
  /** Empty for AWS. Must be reachable from the recorder for anything else. */
  endpoint?: string
  /** Where browsers download from, when it differs from `endpoint`. */
  public_endpoint?: string
  access_key: string
  /** Write-only. Omit on update to keep the stored secret. */
  secret_key?: string
  force_path_style?: boolean
  path_prefix?: string
}

export interface UpdateStorageParams {
  mode: StorageTarget
  /** Omit to keep the stored connection; `null` to disconnect it. */
  s3?: S3ConnectionParams | null
  defaults?: RecordingOptions
}

export interface UsageParams {
  /** Inclusive, UTC. Defaults to the first of the current month. */
  start_date?: string
  /** Inclusive, UTC. Defaults to today. */
  end_date?: string
  unit?: UsageUnit
}

export interface CreateWebhookEndpointParams {
  url: string
  enabled_events: string[]
  description?: string
}

export interface UpdateWebhookEndpointParams {
  url?: string
  enabled_events?: string[]
  description?: string | null
  /** Re-enable an endpoint we disabled after sustained failure. */
  status?: 'enabled' | 'disabled_by_user'
}

export interface ListDeliveriesParams {
  limit?: number
  starting_after?: string
  status?: DeliveryStatus
}

// ── managed calling and push ─────────────────────────────────────────────────

export type PushProvider = 'apns' | 'fcm'
export type MobilePlatform = 'ios' | 'android'
export type PushEnvironment = 'sandbox' | 'production'
export type DeviceTokenType = 'apns_voip' | 'fcm'
export type CallKind = 'audio' | 'video'
export type CallState =
  'ringing' | 'accepted' | 'declined' | 'cancelled' | 'missed' | 'ended' | 'failed'
export type AppHealth =
  | 'ready'
  | 'unverified'
  | 'needs_credential'
  | 'credential_revoked'
  | 'credential_failed'
  | 'disabled'

export interface PushCredential {
  id: string
  object: 'push_credential'
  provider: PushProvider
  label: string
  status: 'active' | 'revoked'
  /** The non-secret identifiers: team and key id (APNs), project and client email (FCM). */
  identifiers: Record<string, string>
  secret_hint: string
  version: number
  validation: {
    status: 'untested' | 'ok' | 'failed'
    checked_at: string | null
    error: string | null
  }
  revoked_at: string | null
  created_at: string
}

export interface PushCredentialRevoked extends PushCredential {
  apps_affected: number
}

export interface ApnsCredentialParams {
  provider: 'apns'
  label: string
  team_id: string
  key_id: string
  /** The full contents of the .p8 file. */
  private_key: string
}

export interface FcmCredentialParams {
  provider: 'fcm'
  label: string
  /** The Firebase service-account JSON, as an object. */
  service_account: Record<string, string>
}

export type CreatePushCredentialParams = ApnsCredentialParams | FcmCredentialParams

export type RotatePushCredentialParams =
  | { label?: string; team_id: string; key_id: string; private_key: string }
  | { label?: string; service_account: Record<string, string> }

export interface AppStats {
  active_devices: number
  invalid_devices: number
  pushes_sent_24h: number
  pushes_failed_24h: number
  invalid_tokens_24h: number
  last_push_at: string | null
}

export interface MobileApp {
  id: string
  object: 'mobile_app'
  name: string
  platform: MobilePlatform
  app_id: string
  push_environment: PushEnvironment
  /** iOS: the APNs topic VoIP pushes go to. */
  voip_topic: string | null
  status: 'active' | 'disabled'
  health: AppHealth
  credential_id: string | null
  credential: PushCredential | null
  external_ref: string | null
  created_at: string
  /** Only when the app is retrieved on its own. */
  stats?: AppStats
}

export interface CreateMobileAppParams {
  name: string
  platform: MobilePlatform
  app_id: string
  push_environment?: PushEnvironment
  credential_id?: string
  external_ref?: string
}

export interface UpdateMobileAppParams {
  name?: string
  /** `null` detaches the credential. */
  credential_id?: string | null
  status?: 'active' | 'disabled'
}

export interface PushDelivery {
  id: string
  object: 'push_delivery'
  app_id: string
  device_id: string | null
  call_id: string
  kind: 'incoming_call' | 'call_ended'
  status: 'queued' | 'sent' | 'failed' | 'invalid_token' | 'expired' | 'skipped'
  attempts: number
  provider_status: number | null
  provider_reason: string | null
  sent_at: string | null
  created_at: string
}

export interface Device {
  id: string
  object: 'device'
  app_id: string
  user_id: string
  installation_id: string
  token_type: DeviceTokenType
  status: 'active' | 'invalid'
  invalid_reason: string | null
  app_version: string | null
  os_version: string | null
  last_seen_at: string
  created_at: string
}

export interface RegisterDeviceParams {
  app_id: string
  /** Your id for the user. Send only an id your backend has already verified. */
  user_id: string
  installation_id: string
  token_type: DeviceTokenType
  token: string
  app_version?: string
  os_version?: string
  locale?: string
}

export interface ListDevicesParams {
  user_id?: string
  app_id?: string
  limit?: number
  starting_after?: string
}

export interface DeviceRemoval {
  object: 'device_removal'
  user_id: string
  devices_removed: number
}

export interface CallParticipant {
  id: string
  name: string | null
}

export interface Call {
  id: string
  object: 'call'
  service: string
  type: CallKind
  state: CallState
  caller: CallParticipant
  recipient: CallParticipant
  room_id: string | null
  event_id: string
  answered_device_id: string | null
  test: boolean
  metadata: Record<string, unknown>
  started_at: string
  expires_at: string
  accepted_at: string | null
  ended_at: string | null
  end_reason: string | null
  duration_seconds: number
  /** Only on the response that creates the call. */
  devices_notified?: number
}

export interface CreateCallParams {
  caller: { id: string; name?: string }
  recipient: { id: string; name?: string }
  type?: CallKind
  /** Which product owns the call. Defaults to `duplex`. */
  service?: string
  /** A UUID. Retrying with the same one returns the same call. */
  request_id?: string
  ttl_seconds?: number
  room_id?: string
  metadata?: Record<string, string | number | boolean>
  /** Rings phones but needs no media, and ends when answered. */
  test?: boolean
}

export interface ListCallsParams {
  user_id: string
  state?: CallState
  active?: boolean
  limit?: number
  starting_after?: string
}

/** Who is acting on a call. Your backend has already authenticated them. */
export interface CallActor {
  user_id: string
  device_id?: string
}

export interface CallCredentials {
  object: 'call_credentials'
  call_id: string
  room_id: string
  identity: string
  url: string
  token: string
  expires_at: string
}
