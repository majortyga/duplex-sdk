# @duplex-sdk/server

Create and manage voice and video rooms from your backend. The Duplex server SDK issues a short-lived join token for each participant and gives you access to room management, audio recordings, usage reports, and webhooks.

## Installation

```bash
npm install @duplex-sdk/server
```

Use Node.js 20 or later. The package uses ES module imports and includes TypeScript declarations. You also need a Duplex project and a secret API key for that project.

## Configure your backend

The server SDK sends REST requests to `https://api.duplex.ng` by default. If you run your own Duplex deployment, set `DUPLEX_API_URL` to its API origin. The browser or mobile app connects to the separate media URL in the token response.

Store `DUPLEX_API_KEY` in your server environment or secret manager. Use a secret project key that starts with `sk_`. Keep it out of browser bundles, mobile apps, and logs.

```js
import { Duplex } from '@duplex-sdk/server'

const apiKey = process.env.DUPLEX_API_KEY
const baseUrl = process.env.DUPLEX_API_URL || 'https://api.duplex.ng'

if (!apiKey) {
  throw new Error('Set DUPLEX_API_KEY on your server.')
}

export const duplex = new Duplex({ apiKey, baseUrl })
```

## Create a room and let someone join

A room is where people meet. A join token gives one person permission to enter one room. Your application decides who belongs in each room.

Create a room when your application creates a call or meeting. Save the returned `room.id` with your application record so you can issue tokens for that same room later. A room name is unique among active rooms in a project and can be reused after the room ends.

```js
const room = await duplex.rooms.create(
  { name: 'appointment-4821', max_participants: 2 },
  { idempotencyKey: 'create-appointment-4821' },
)
```

In your join endpoint, authenticate the person and check they may join the room. Read the room ID and participant identity from your own application records before issuing the token. The IDs in this example stand in for those trusted values.

```js
const join = await duplex.tokens.create({
  room_id: room.id,
  identity: 'user-77',
  name: 'Musa',
  role: 'publisher',
  ttl_seconds: 600,
})

const credentials = { token: join.token, url: join.url }
```

Return `credentials` as JSON to the client that requested them. Give each participant a distinct identity within the room. Use `publisher` for someone who will share audio or video, `subscriber` for a receive-only participant, or `moderator` for a participant who needs moderation permissions.

Token lifetime is measured in seconds. A token that expires can no longer be used for a new join. An existing connection can remain in the room until it disconnects or the room ends.

Pass both fields to the [browser SDK](https://www.npmjs.com/package/@duplex-sdk/client), [React web UI](https://www.npmjs.com/package/@duplex-sdk/react), or [React Native SDK](https://www.npmjs.com/package/@duplex-sdk/react-native).

## Rooms and participants

Use `rooms.get(roomId)` to read one room and `rooms.listParticipants(roomId)` to see who is connected. Use `rooms.removeParticipant(roomId, identity)` to remove one person or `rooms.end(roomId)` to close the room for everyone.

For one page of rooms, call `rooms.list()`. The result contains `data`, `has_more`, and `next_cursor`. Pass the cursor as `starting_after` to request the next page. To walk all pages, use `listAll()`.

```js
for await (const activeRoom of duplex.rooms.listAll({ status: 'active' })) {
  console.log(activeRoom.id, activeRoom.name)
}
```

## Audio recordings and usage

To start an audio recording during a call, use `duplex.rooms.startRecording(roomId)`. You can set `record: true` when creating a room to start recording once someone publishes media. Use `duplex.recordings.stop(recordingId)` to stop an individual recording. Give participants any recording notice or consent controls your application requires.

Wait for a recording to reach `completed` before requesting a download. You can check its status with `recordings.get(recordingId)` or listen for the `recording.completed` webhook.

```js
const link = await duplex.recordings.downloadUrl(recordingId, {
  expires_in_seconds: 900,
})
```

The returned `link.url` expires. Check a viewer's permission before sharing it. Use `storage.get()`, `storage.update()`, and `storage.test()` to inspect, configure, and test recording storage. Use `usage.summary()` to retrieve usage for a date range. [Recording API](https://api.duplex.ng/docs) · [Usage API](https://api.duplex.ng/docs)

## Ring a phone: calls and push

Duplex can run the incoming-call push for your app (Apple PushKit and CallKit, Firebase and Android Telecom) and track the call until it is answered. Your backend holds the key; the phone only ever talks to your backend.

```ts
// One-off setup, with a key that has the push:admin scope
const credential = await duplex.pushCredentials.create({
  provider: 'apns',
  label: 'Acme team key',
  team_id: 'ABCDE12345',
  key_id: 'KEYID12345',
  private_key: fs.readFileSync('AuthKey_KEYID12345.p8', 'utf8'),
})
const app = await duplex.apps.create({
  name: 'Acme Driver',
  platform: 'ios',
  app_id: 'com.acme.driver',
  push_environment: 'production',
  credential_id: credential.id,
})
await duplex.apps.validate(app.id) // app.health should be "ready"

// Each time the app reports a push token (devices:write)
await duplex.devices.register({
  app_id: app.id,
  user_id: user.id, // an id your backend has already verified
  installation_id,
  token_type: 'apns_voip',
  token,
})

// A call (calls:write)
const call = await duplex.calls.create({
  caller: { id: 'rider-12', name: 'Ada' },
  recipient: { id: 'driver-77', name: 'Tunde' },
  request_id: crypto.randomUUID(), // a retry never rings twice
})
await duplex.calls.answer(call.id, { user_id: 'driver-77', device_id })
const { url, token: mediaToken } = await duplex.calls.credentials(call.id, {
  user_id: 'driver-77',
  device_id,
})
```

Push credentials are encrypted when stored and never returned. Use `duplex.apps.listDeliveries(app.id)` to see why a phone did not ring, and `duplex.devices.deleteForUser(userId)` when a user deletes their account. Set `service` on a call when the phone also carries another product's calls. [Step-by-step guide](https://api.duplex.ng/docs)

## Verify webhooks

Duplex can notify your backend when a room starts or ends, a participant joins or leaves, or a recording completes or fails. Configure a destination with `webhookEndpoints.create()` or through your project's webhook settings. Store the destination's signing secret on your server.

Give `constructEvent()` the original HTTP request body and its `X-Signature` header. If your framework parses JSON automatically, configure this route to preserve the raw body. The example uses the standard Fetch `Request` and `Response` objects. Supply your own `saveEvent` function to store or queue verified events.

```js
import { Webhooks } from '@duplex-sdk/server'

const webhooks = new Webhooks()

export async function receiveDuplexWebhook(request, signingSecret, saveEvent) {
  const body = await request.text()
  let event

  try {
    event = webhooks.constructEvent(body, request.headers.get('X-Signature'), signingSecret)
  } catch {
    return new Response('Invalid webhook', { status: 400 })
  }

  await saveEvent(event)
  return new Response(null, { status: 204 })
}
```

Store `event.id` with the record you process. Duplex may deliver the same event again, and the ID stays the same on a retry. Acknowledge the delivery after your application saves it or queues it successfully. [Webhook API and event reference](https://api.duplex.ng/docs)

## Errors and retries

A failed API response throws a `DuplexError` with a machine-readable `code`, HTTP `status`, and a `requestId` when the server provides one. For a validation error, inspect `issues` for the fields that need attention. A request that fails at the network level can throw a `DuplexConnectionError`. Keep the request ID when troubleshooting a failed API request.

The SDK uses up to three attempts by default, including the first attempt. Set `maxRetries: 1` in the client options for a single attempt. Use `timeoutMs` to change the deadline for each attempt.

The SDK sets an idempotency key for each POST so that retries can reuse the original result. If your application will repeat an operation across process restarts, supply your own `idempotencyKey`. Reuse it with the same request body for the same operation and generate a new key for each new operation.

## Documentation and license

[Duplex REST API reference](https://api.duplex.ng/docs) · [Source repository](https://github.com/majortyga/duplex-sdk) · [MIT license](https://github.com/majortyga/duplex-sdk/blob/main/LICENSE)
