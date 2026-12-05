# Backend: rooms and tokens

Confirm every name below against `read_doc rooms`, `tokens` and `sdk-server`
before relying on it.

## The one endpoint your app needs

A route in the user's own backend that (1) authenticates the caller, (2) checks
they may join this conversation, (3) gets or creates the room, (4) returns only
`token` and `url`.

```ts
import { Duplex } from '@duplex-sdk/server'

const apiKey = process.env.DUPLEX_API_KEY
if (!apiKey) throw new Error('Set DUPLEX_API_KEY on the server.')
export const duplex = new Duplex({ apiKey, baseUrl: process.env.DUPLEX_API_URL })

export async function joinToken(user: { id: string; name: string }, conversationId: string) {
  const roomName = `conversation-${conversationId}` // your own id: names are unique among ACTIVE rooms
  const room = await duplex.rooms
    .create({ name: roomName, max_participants: 2 }, { idempotencyKey: roomName })
    .catch(async (error) => {
      if (error.code !== 'room_name_conflict') throw error
      return (await duplex.rooms.list({ name: roomName, status: 'active' })).data[0]
    })
  return duplex.tokens.create({
    room_id: room.id,
    identity: user.id, // unique within the room; shows up on webhooks and usage
    name: user.name,
    role: 'publisher',
  })
}
```

Return `{ token, url }` and nothing else.

## Decisions to make on purpose

- **Room naming.** Use the user's own conversation id so both people land in the
  same room and a retry is harmless. Names are unique among _active_ rooms only,
  so a finished conversation can be reopened under the same name.
- **Roles.** `publisher` talks; `subscriber` only listens (a webinar audience);
  `moderator` can manage others. Default to the least that works.
- **Room lifetime.** A room ends itself `empty_timeout_s` after the last person
  leaves (60 s by default). End one explicitly with `DELETE /v1/rooms/{room_id}`.
- **Identity.** One identity per person per room. Reusing it while connected is
  `identity_in_use`: usually a second tab; decide whether to reject or replace.
- **Max participants** caps cost and abuse. Set it to the real number.

## Without the Node SDK

```bash
curl -X POST "$DUPLEX_API_URL/v1/rooms" \
  -H "Authorization: Bearer $DUPLEX_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"name":"conversation-42","max_participants":2}'
```

Any language works the same way: Bearer auth, JSON bodies, `Idempotency-Key` on
POSTs, problem+json errors. `read_doc conventions` covers pagination, rate-limit
headers and versioning.

## Test keys and live keys

`sk_test_…` and `sk_live_…` address separate projects: a room made with one is a
404 to the other. Build against test; the go-live checklist covers the switch.
