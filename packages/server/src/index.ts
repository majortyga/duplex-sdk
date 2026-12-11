import { HttpClient, type ClientOptions, type RequestOptions } from './http.js'
import type {
  Call,
  CallActor,
  CallCredentials,
  CreateCallParams,
  CreateMobileAppParams,
  CreatePushCredentialParams,
  CreateRoomParams,
  CreateTokenParams,
  CreateWebhookEndpointParams,
  Deleted,
  Device,
  DeviceRemoval,
  DownloadUrlParams,
  List,
  ListCallsParams,
  ListDevicesParams,
  ListDeliveriesParams,
  ListRecordingsParams,
  ListRoomsParams,
  MobileApp,
  Participant,
  PushCredential,
  PushCredentialRevoked,
  PushDelivery,
  RegisterDeviceParams,
  Recording,
  RecordingDownload,
  RecordingOptions,
  RotatePushCredentialParams,
  Room,
  StorageConfig,
  StorageTest,
  Token,
  UpdateMobileAppParams,
  UpdateStorageParams,
  UpdateWebhookEndpointParams,
  UsageParams,
  UsageSummary,
  WebhookDelivery,
  WebhookEndpoint,
} from './types.js'
import { Webhooks } from './webhooks.js'

export {
  DUPLEX_ERROR_CODES,
  DuplexError,
  DuplexConnectionError,
  type DuplexErrorCode,
  type ProblemDetails,
} from './errors.js'
export { Webhooks, WebhookSignatureError, type DuplexEvent, type EventType } from './webhooks.js'
export type { ClientOptions, RequestOptions, HttpMethod } from './http.js'
export * from './types.js'

const id = encodeURIComponent

/** Spreads only what was given, so `exactOptionalPropertyTypes` holds end to end. */
function withOptions(options: RequestOptions | undefined) {
  return options === undefined ? {} : { options }
}

function withParams(params: object | undefined) {
  return params === undefined ? {} : { params: { ...params } }
}

/**
 * The Duplex server SDK.
 *
 * ```ts
 * const duplex = new Duplex({ apiKey: process.env.DUPLEX_API_KEY })
 *
 * const room = await duplex.rooms.create({ name: 'ride-4821', record: true })
 * const token = await duplex.tokens.create({ room_id: room.id, identity: 'driver-77' })
 * // send `token.token` and `token.url` to the client - never the API key
 * ```
 *
 * Resources are grouped the way the URLs are, so a method is findable from the
 * reference and the reference is findable from a method.
 */
export class Duplex {
  readonly rooms: Rooms
  readonly tokens: Tokens
  readonly recordings: Recordings
  readonly storage: Storage
  readonly usage: Usage
  readonly webhookEndpoints: WebhookEndpoints
  /** Apple (APNs) and Firebase (FCM) keys. Needs the `push:admin` scope. */
  readonly pushCredentials: PushCredentials
  /** Your iOS and Android apps. Needs the `push:admin` scope. */
  readonly apps: MobileApps
  /** Phones registered to receive calls. Needs `devices:write`. */
  readonly devices: Devices
  /** Ring a user's phones and run the call. Needs `calls:write`. */
  readonly calls: Calls
  /** Signature verification. Stateless - no API key needed. */
  readonly webhooks = new Webhooks()

  constructor(options: ClientOptions) {
    const http = new HttpClient(options)
    this.rooms = new Rooms(http)
    this.tokens = new Tokens(http)
    this.recordings = new Recordings(http)
    this.storage = new Storage(http)
    this.usage = new Usage(http)
    this.webhookEndpoints = new WebhookEndpoints(http)
    this.pushCredentials = new PushCredentials(http)
    this.apps = new MobileApps(http)
    this.devices = new Devices(http)
    this.calls = new Calls(http)
  }
}

/** Walks every page of a list endpoint. */
async function* paginate<T extends { id: string }>(
  fetchPage: (startingAfter: string | undefined) => Promise<List<T>>,
): AsyncGenerator<T> {
  let cursor: string | undefined
  for (;;) {
    const page = await fetchPage(cursor)
    yield* page.data
    if (!page.has_more || page.next_cursor === null) return
    cursor = page.next_cursor
  }
}

class Rooms {
  constructor(private readonly http: HttpClient) {}

  create(params: CreateRoomParams, options?: RequestOptions): Promise<Room> {
    return this.http.request('POST', '/v1/rooms', { body: params, ...withOptions(options) })
  }

  list(params?: ListRoomsParams, options?: RequestOptions): Promise<List<Room>> {
    return this.http.request('GET', '/v1/rooms', { ...withParams(params), ...withOptions(options) })
  }

  /** Every room, across pages: `for await (const room of duplex.rooms.listAll())`. */
  listAll(params?: Omit<ListRoomsParams, 'starting_after'>): AsyncGenerator<Room> {
    return paginate((startingAfter) =>
      this.list({
        ...params,
        ...(startingAfter === undefined ? {} : { starting_after: startingAfter }),
      }),
    )
  }

  get(roomId: string, options?: RequestOptions): Promise<Room> {
    return this.http.request('GET', `/v1/rooms/${id(roomId)}`, withOptions(options))
  }

  /** Idempotent - ending an ended room returns it rather than failing. */
  end(roomId: string, options?: RequestOptions): Promise<Deleted> {
    return this.http.request('DELETE', `/v1/rooms/${id(roomId)}`, withOptions(options))
  }

  /** A live snapshot from the media network, not a paginated resource. */
  listParticipants(roomId: string, options?: RequestOptions): Promise<List<Participant>> {
    return this.http.request('GET', `/v1/rooms/${id(roomId)}/participants`, withOptions(options))
  }

  removeParticipant(roomId: string, identity: string, options?: RequestOptions): Promise<Deleted> {
    return this.http.request(
      'DELETE',
      `/v1/rooms/${id(roomId)}/participants/${id(identity)}`,
      withOptions(options),
    )
  }

  /**
   * Start recording a call already in progress. Audio only: the whole room,
   * mixed. Options fall back to the project's recording defaults.
   */
  startRecording(
    roomId: string,
    recording: RecordingOptions = {},
    options?: RequestOptions,
  ): Promise<Recording> {
    return this.http.request('POST', `/v1/rooms/${id(roomId)}/recordings`, {
      body: recording,
      ...withOptions(options),
    })
  }
}

class PushCredentials {
  constructor(private readonly http: HttpClient) {}

  /** The secret is encrypted on arrival and never returned by any call. */
  create(params: CreatePushCredentialParams, options?: RequestOptions): Promise<PushCredential> {
    return this.http.request('POST', '/v1/push_credentials', {
      body: params,
      ...withOptions(options),
    })
  }

  list(options?: RequestOptions): Promise<List<PushCredential>> {
    return this.http.request('GET', '/v1/push_credentials', withOptions(options))
  }

  get(credentialId: string, options?: RequestOptions): Promise<PushCredential> {
    return this.http.request(
      'GET',
      `/v1/push_credentials/${id(credentialId)}`,
      withOptions(options),
    )
  }

  /** Replaces the secret and keeps the id, so apps using it keep working. */
  rotate(
    credentialId: string,
    params: RotatePushCredentialParams,
    options?: RequestOptions,
  ): Promise<PushCredential> {
    return this.http.request('POST', `/v1/push_credentials/${id(credentialId)}/rotate`, {
      body: params,
      ...withOptions(options),
    })
  }

  /** Asks Apple or Google whether the credential is accepted. Read `validation.status`. */
  validate(credentialId: string, options?: RequestOptions): Promise<PushCredential> {
    return this.http.request(
      'POST',
      `/v1/push_credentials/${id(credentialId)}/validate`,
      withOptions(options),
    )
  }

  /** Destroys the stored secret. Irreversible: to use the key again, upload it again. */
  revoke(credentialId: string, options?: RequestOptions): Promise<PushCredentialRevoked> {
    return this.http.request(
      'POST',
      `/v1/push_credentials/${id(credentialId)}/revoke`,
      withOptions(options),
    )
  }
}

class MobileApps {
  constructor(private readonly http: HttpClient) {}

  create(params: CreateMobileAppParams, options?: RequestOptions): Promise<MobileApp> {
    return this.http.request('POST', '/v1/apps', { body: params, ...withOptions(options) })
  }

  list(options?: RequestOptions): Promise<List<MobileApp>> {
    return this.http.request('GET', '/v1/apps', withOptions(options))
  }

  get(appId: string, options?: RequestOptions): Promise<MobileApp> {
    return this.http.request('GET', `/v1/apps/${id(appId)}`, withOptions(options))
  }

  update(
    appId: string,
    params: UpdateMobileAppParams,
    options?: RequestOptions,
  ): Promise<MobileApp> {
    return this.http.request('PATCH', `/v1/apps/${id(appId)}`, {
      body: params,
      ...withOptions(options),
    })
  }

  /** Removes the app and every device registered to it. */
  delete(appId: string, options?: RequestOptions): Promise<Deleted> {
    return this.http.request('DELETE', `/v1/apps/${id(appId)}`, withOptions(options))
  }

  /** Checks the app's credential with Apple or Google and returns the app with fresh `health`. */
  validate(appId: string, options?: RequestOptions): Promise<MobileApp> {
    return this.http.request('POST', `/v1/apps/${id(appId)}/validate`, withOptions(options))
  }

  /** Recent push attempts: the first place to look when a phone did not ring. */
  listDeliveries(
    appId: string,
    params?: { call_id?: string; limit?: number },
    options?: RequestOptions,
  ): Promise<List<PushDelivery>> {
    return this.http.request('GET', `/v1/apps/${id(appId)}/deliveries`, {
      ...withParams(params),
      ...withOptions(options),
    })
  }
}

class Devices {
  constructor(private readonly http: HttpClient) {}

  /**
   * Idempotent: the same `installation_id` updates one record. Call it after
   * login and whenever the OS gives the app a new token. The token is encrypted
   * at rest and never returned.
   */
  register(params: RegisterDeviceParams, options?: RequestOptions): Promise<Device> {
    return this.http.request('PUT', '/v1/devices', { body: params, ...withOptions(options) })
  }

  list(params?: ListDevicesParams, options?: RequestOptions): Promise<List<Device>> {
    return this.http.request('GET', '/v1/devices', {
      ...withParams(params),
      ...withOptions(options),
    })
  }

  get(deviceId: string, options?: RequestOptions): Promise<Device> {
    return this.http.request('GET', `/v1/devices/${id(deviceId)}`, withOptions(options))
  }

  /** Call on logout from that phone. */
  delete(deviceId: string, options?: RequestOptions): Promise<Deleted> {
    return this.http.request('DELETE', `/v1/devices/${id(deviceId)}`, withOptions(options))
  }

  /** Every device of a user: "log out everywhere", and account deletion. */
  deleteForUser(userId: string, options?: RequestOptions): Promise<DeviceRemoval> {
    return this.http.request('DELETE', `/v1/users/${id(userId)}/devices`, withOptions(options))
  }
}

class Calls {
  constructor(private readonly http: HttpClient) {}

  /** Rings the recipient's phones. Send a `request_id` so a retry never rings twice. */
  create(params: CreateCallParams, options?: RequestOptions): Promise<Call> {
    return this.http.request('POST', '/v1/calls', { body: params, ...withOptions(options) })
  }

  /** The calls a user took part in. `active: true` finds one still ringing or in progress. */
  list(params: ListCallsParams, options?: RequestOptions): Promise<List<Call>> {
    return this.http.request('GET', '/v1/calls', {
      params: {
        ...params,
        ...(params.active === undefined ? {} : { active: String(params.active) }),
      },
      ...withOptions(options),
    })
  }

  get(callId: string, userId: string, options?: RequestOptions): Promise<Call> {
    return this.http.request('GET', `/v1/calls/${id(callId)}`, {
      params: { user_id: userId },
      ...withOptions(options),
    })
  }

  answer(callId: string, actor: CallActor, options?: RequestOptions): Promise<Call> {
    return this.action(callId, 'answer', actor, options)
  }

  decline(callId: string, actor: CallActor, options?: RequestOptions): Promise<Call> {
    return this.action(callId, 'decline', actor, options)
  }

  cancel(callId: string, actor: CallActor, options?: RequestOptions): Promise<Call> {
    return this.action(callId, 'cancel', actor, options)
  }

  end(callId: string, actor: CallActor, options?: RequestOptions): Promise<Call> {
    return this.action(callId, 'end', actor, options)
  }

  /**
   * Media credentials for an accepted call, for the caller or the phone that
   * answered. Valid for about two minutes: fetch them when joining.
   */
  credentials(
    callId: string,
    actor: CallActor,
    options?: RequestOptions,
  ): Promise<CallCredentials> {
    return this.http.request('POST', `/v1/calls/${id(callId)}/token`, {
      body: actor,
      ...withOptions(options),
    })
  }

  private action(
    callId: string,
    action: 'answer' | 'decline' | 'cancel' | 'end',
    actor: CallActor,
    options?: RequestOptions,
  ): Promise<Call> {
    return this.http.request('POST', `/v1/calls/${id(callId)}/${action}`, {
      body: actor,
      ...withOptions(options),
    })
  }
}

class Tokens {
  constructor(private readonly http: HttpClient) {}

  /**
   * Mint a join token. This is the only thing your client ever receives - the
   * token opens exactly one room, for the role you chose, until it expires.
   */
  create(params: CreateTokenParams, options?: RequestOptions): Promise<Token> {
    return this.http.request('POST', '/v1/tokens', { body: params, ...withOptions(options) })
  }
}

class Recordings {
  constructor(private readonly http: HttpClient) {}

  get(recordingId: string, options?: RequestOptions): Promise<Recording> {
    return this.http.request('GET', `/v1/recordings/${id(recordingId)}`, withOptions(options))
  }

  list(params?: ListRecordingsParams, options?: RequestOptions): Promise<List<Recording>> {
    return this.http.request('GET', '/v1/recordings', {
      ...withParams(params),
      ...withOptions(options),
    })
  }

  listAll(params?: Omit<ListRecordingsParams, 'starting_after'>): AsyncGenerator<Recording> {
    return paginate((startingAfter) =>
      this.list({
        ...params,
        ...(startingAfter === undefined ? {} : { starting_after: startingAfter }),
      }),
    )
  }

  stop(recordingId: string, options?: RequestOptions): Promise<Recording> {
    return this.http.request('DELETE', `/v1/recordings/${id(recordingId)}`, withOptions(options))
  }

  /**
   * Permanently deletes the recording's file - from your own bucket or from ours.
   *
   * Irreversible. The record is kept, with `deleted_at` set, so usage history
   * still adds up. Deleting one that is already gone returns it unchanged.
   * Throws `recording_still_active` while it is being captured - `stop` it first.
   */
  deleteFile(recordingId: string, options?: RequestOptions): Promise<Recording> {
    return this.http.request(
      'DELETE',
      `/v1/recordings/${id(recordingId)}/file`,
      withOptions(options),
    )
  }

  /**
   * A signed, expiring link straight to storage - your own bucket, when the
   * project forwards there.
   *
   * Only available once the recording reports `completed` - that is the point
   * the upload finished. Do not store the URL; mint a new one when you need it.
   */
  downloadUrl(
    recordingId: string,
    params?: DownloadUrlParams,
    options?: RequestOptions,
  ): Promise<RecordingDownload> {
    return this.http.request('GET', `/v1/recordings/${id(recordingId)}/download`, {
      ...withParams(params),
      ...withOptions(options),
    })
  }
}

class Storage {
  constructor(private readonly http: HttpClient) {}

  /** Where recordings go, and their default audio settings. Never includes the secret. */
  get(options?: RequestOptions): Promise<StorageConfig> {
    return this.http.request('GET', '/v1/storage', withOptions(options))
  }

  /**
   * Forward recordings straight to your own S3-compatible bucket, or use
   * platform storage. Omit `s3.secret_key` to keep the stored one.
   */
  update(params: UpdateStorageParams, options?: RequestOptions): Promise<StorageConfig> {
    return this.http.request('PUT', '/v1/storage', { body: params, ...withOptions(options) })
  }

  /** Writes and deletes a probe object with the stored credentials. Read `ok`. */
  test(options?: RequestOptions): Promise<StorageTest> {
    return this.http.request('POST', '/v1/storage/test', withOptions(options))
  }
}

class Usage {
  constructor(private readonly http: HttpClient) {}

  /** Amounts are kobo, as strings. Never parse them into a number to sum. */
  summary(params?: UsageParams, options?: RequestOptions): Promise<UsageSummary> {
    return this.http.request('GET', '/v1/usage', { ...withParams(params), ...withOptions(options) })
  }
}

class WebhookEndpoints {
  constructor(private readonly http: HttpClient) {}

  /** The response carries `secret` exactly once. Store it before you discard it. */
  create(
    params: CreateWebhookEndpointParams,
    options?: RequestOptions,
  ): Promise<WebhookEndpoint & { secret: string }> {
    return this.http.request('POST', '/v1/webhook_endpoints', {
      body: params,
      ...withOptions(options),
    })
  }

  list(options?: RequestOptions): Promise<List<WebhookEndpoint>> {
    return this.http.request('GET', '/v1/webhook_endpoints', withOptions(options))
  }

  get(endpointId: string, options?: RequestOptions): Promise<WebhookEndpoint> {
    return this.http.request('GET', `/v1/webhook_endpoints/${id(endpointId)}`, withOptions(options))
  }

  update(
    endpointId: string,
    params: UpdateWebhookEndpointParams,
    options?: RequestOptions,
  ): Promise<WebhookEndpoint> {
    return this.http.request('PATCH', `/v1/webhook_endpoints/${id(endpointId)}`, {
      body: params,
      ...withOptions(options),
    })
  }

  delete(endpointId: string, options?: RequestOptions): Promise<Deleted> {
    return this.http.request(
      'DELETE',
      `/v1/webhook_endpoints/${id(endpointId)}`,
      withOptions(options),
    )
  }

  listDeliveries(
    endpointId: string,
    params?: ListDeliveriesParams,
    options?: RequestOptions,
  ): Promise<List<WebhookDelivery>> {
    return this.http.request('GET', `/v1/webhook_endpoints/${id(endpointId)}/deliveries`, {
      ...withParams(params),
      ...withOptions(options),
    })
  }

  retryDelivery(
    endpointId: string,
    deliveryId: string,
    options?: RequestOptions,
  ): Promise<WebhookDelivery> {
    return this.http.request(
      'POST',
      `/v1/webhook_endpoints/${id(endpointId)}/deliveries/${id(deliveryId)}/retry`,
      withOptions(options),
    )
  }
}
