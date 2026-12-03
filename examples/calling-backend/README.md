# Calling backend example

This single-process Express example uses `@duplex-sdk/server` and a local SQLite database. It shows application-owned users, sessions, invitations, per-device registration, authorized room tokens, history, and SSE. Use Node 22.13 or newer. An existing Duplex project supplies a server API URL and private key.

1. Run `pnpm install --frozen-lockfile` at the repository root.
2. In this directory copy `.env.example` to `.env` and configure the Duplex URL and private API key.
3. Create the private `users.local.json` file as an array of `{ "id", "displayName", "loginCode" }` objects. Use at least two distinct user IDs and cryptographically random access codes of at least 32 characters. Distribute each user’s code privately.
4. From the root run `pnpm exec turbo run build --filter=@duplex/example-calling-backend`, then `pnpm --filter @duplex/example-calling-backend start`.

The example binds to the local loopback address by default. Use HTTPS for mobile clients and a reverse proxy that preserves SSE. Set `DUPLEX_WEBHOOK_SECRET` and register `POST /webhooks/duplex` with Duplex to close invitations on signed `room.ended` events. Protect the SQLite file and server-only config files with filesystem permissions. To demo group media, set `DUPLEX_GROUP_ROOM_ID` to a room that every demo user is allowed to join.

## API

| Route                                               | Behavior                                                               |
| --------------------------------------------------- | ---------------------------------------------------------------------- |
| `POST /sessions`, `DELETE /sessions/current`        | Sign in with an application access code and revoke the current session |
| `GET /me`, `GET /users`                             | Read the authenticated identity and directory                          |
| `POST /devices/voip`, `DELETE /devices/voip/:id`    | Upsert or remove a device owned by the signed-in user                  |
| `POST /calls`, `GET /calls/:id`                     | Create and read an invitation                                          |
| `POST /calls/:id/{answer,decline,cancel,end,token}` | Apply role-checked actions or mint a two-minute scoped media token     |
| `GET /calls/{history,active}`                       | Fetch this user’s recent and active invitations                        |
| `GET /calls/:id/events`                             | Authenticated SSE starting with the latest state                       |
| `POST /groups/token`                                | Mint a token for the configured demo group room                        |

Use `Authorization: Bearer <session>` and an installation UUID in `X-Device-ID`. Pass a UUID `requestId` to replay a call creation safely. Only one recipient device may accept the invitation. The room token endpoint derives identity from the session. SSE clients should reconnect and consume the first snapshot. Application history measures the accepted invitation window. Actual media usage and billing come from Duplex.

## Push setup

- `CALLING_APNS_CONFIG` points to private JSON with `teamId`, `keyId`, `key` (the `.p8` file content), `bundleId`, and `sandbox` (boolean). Match the build’s signing environment and enable push for the bundle in Apple Developer. The provider sends immediate-expiration VoIP pushes to the `.voip` topic.
- `CALLING_FCM_CONFIG` points to a Firebase service account JSON for a project with FCM HTTP v1 enabled. Grant permission to send messages. The corresponding Android app uses the matching `google-services.json`. Android gets data-only high-priority incoming and call-ended messages.
- Without credentials, foreground invitation reconciliation is available in the example app. The backend expires invitations and queues room cleanup in SQLite, including retries after restart. The example has no multi-instance worker coordination. Use a single backend process per database and set deployment-appropriate limits and identity management for customer use.

On two signed-in native devices, place audio and video calls in each direction. Answer from the app and system UI. Test cancelling, declining, picking up on another device, timeout, and remote hang-up. Repeat with each app foregrounded, backgrounded, and on the lock screen. Check call history on both devices. The physical-device and provider results are tracked in the [engineering report](../../docs/sdk/native-implementation.md).
