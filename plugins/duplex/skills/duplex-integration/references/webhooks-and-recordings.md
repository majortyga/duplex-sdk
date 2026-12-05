# Webhooks and recordings

Confirm against `read_doc webhooks`, `recordings` and `storage`.

## Webhooks

Six events: `room.started`, `room.ended`, `participant.joined`,
`participant.left`, `recording.completed`, `recording.failed`. Each delivery is
signed in the `X-Signature` header.

```ts
import express from 'express'
import { Webhooks } from '@duplex-sdk/server'

const webhooks = new Webhooks()

// express.raw, not express.json: the signature covers the exact bytes received.
app.post('/hooks/duplex', express.raw({ type: 'application/json' }), (req, res) => {
  const event = webhooks.constructEvent(
    req.body,
    req.header('X-Signature'),
    process.env.DUPLEX_WEBHOOK_SECRET,
  )
  // Respond fast; do the work after. A slow or failing endpoint is retried, then dead-lettered.
  res.sendStatus(204)
})
```

- **Raw body or it will not verify.** Re-serialised JSON never matches. A framework
  that parses JSON before your handler is the cause of nearly every "signature failed".
- **Deliveries can repeat.** Deduplicate on the event `id`.
- **Order is not guaranteed.** `participant.left` can arrive before a late
  `participant.joined` is retried. Key state on timestamps, not arrival order.
- The signing secret (`whsec_…`) is shown once when the endpoint is created.
- Debug with `verify_webhook` (local, nothing sent anywhere) and the delivery
  log and retry in the console.

## Recording

Two ways to start: `auto_record` on the room (every call), or
`startRecording(room_id)` on a live room. It is audio, the whole room mixed. Then:

1. `recording.completed` arrives (or poll `get_recording` until `status` is
   `completed`). Only `completed` means the file exists.
2. Fetch a **signed download URL** on demand, with the shortest expiry that works.
   It is a bearer link: do not store it, log it or put it in code.
3. A recording is written to the project's own S3-compatible bucket when one is
   connected (`test_storage` proves the credentials), otherwise to the
   platform's bucket.

### Deleting

`delete_recording_file` / `DELETE /v1/recordings/{id}/file` permanently removes
the file from whichever bucket holds it. The record stays with `deleted_at`;
download then returns `recording_deleted` (410). An active recording must be
stopped first (`recording_still_active`).

- Files in the **user's own bucket are never deleted automatically**. Only they,
  or you with their explicit confirmation, delete those.
- Files on the platform's storage may be removed by the operator's retention
  policy. If the user needs them longer, they must download them or connect
  their own bucket. Say so when you design the recording flow.
