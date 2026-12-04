import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Webhook verification.
 *
 * The signature covers `timestamp.body`, not the body alone. Without the
 * timestamp inside the signed material, anyone who captures one delivery can
 * replay it forever; with it, you reject anything outside a window and they
 * cannot move the clock without invalidating the HMAC.
 *
 * Verify against the **raw request body**, byte for byte. `JSON.parse` followed
 * by `JSON.stringify` reorders keys and changes whitespace, and the signature
 * will never match again. Most frameworks need to be told to keep the raw body;
 * that is the single most common reason verification fails.
 */

export const EVENT_TYPES = [
  'room.started',
  'room.ended',
  'participant.joined',
  'participant.left',
  'recording.completed',
  'recording.failed',
] as const

export type EventType = (typeof EVENT_TYPES)[number]

/** Deliveries older than this are replays. Five minutes, matching the API. */
export const SIGNATURE_TOLERANCE_SECONDS = 300

export const SIGNATURE_HEADER = 'X-Signature'

interface BaseEvent<T extends EventType, D> {
  /** Unique per event. Use it to make your handler idempotent - we retry. */
  id: string
  object: 'event'
  type: T
  created_at: string
  data: D
}

interface RoomData {
  room_id: string
  session_id: string
  room_name: string | null
}

interface ParticipantData extends RoomData {
  identity: string
  name: string | null
  joined_at: string
}

interface RecordingData extends RoomData {
  egress_id: string
  /** Seconds of recorded media. Null if the recording failed before any. */
  duration_s: number | null
  /** Bytes, as a string - files exceed what a JS number holds exactly. */
  size_bytes: string | null
  /** The object key in your bucket. Fetch it with `recordings.downloadUrl()`. */
  storage_key: string | null
}

export type RoomStartedEvent = BaseEvent<'room.started', RoomData>
export type RoomEndedEvent = BaseEvent<'room.ended', RoomData>
export type ParticipantJoinedEvent = BaseEvent<'participant.joined', ParticipantData>
export type ParticipantLeftEvent = BaseEvent<'participant.left', ParticipantData>
export type RecordingCompletedEvent = BaseEvent<'recording.completed', RecordingData>
export type RecordingFailedEvent = BaseEvent<'recording.failed', RecordingData>

/**
 * Every event we send, as a discriminated union.
 *
 * `switch (event.type)` narrows `event.data` to the right shape, and adding a
 * case for an event that does not exist is a compile error.
 */
export type DuplexEvent =
  | RoomStartedEvent
  | RoomEndedEvent
  | ParticipantJoinedEvent
  | ParticipantLeftEvent
  | RecordingCompletedEvent
  | RecordingFailedEvent

export class WebhookSignatureError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WebhookSignatureError'
  }
}

function parseHeader(header: string): { t: number; v1: string } | null {
  const parts = new Map<string, string>()
  for (const segment of header.split(',')) {
    const separator = segment.indexOf('=')
    if (separator > 0) {
      parts.set(segment.slice(0, separator).trim(), segment.slice(separator + 1).trim())
    }
  }
  const t = Number(parts.get('t'))
  const v1 = parts.get('v1')
  if (!Number.isFinite(t) || v1 === undefined) {
    return null
  }
  return { t, v1 }
}

export class Webhooks {
  /** The hex HMAC-SHA256 over `<unix seconds>.<raw body>`. */
  sign(secret: string, timestampSeconds: number, body: string): string {
    return createHmac('sha256', secret).update(`${timestampSeconds}.${body}`).digest('hex')
  }

  /**
   * Verify a delivery and return the typed event.
   *
   * ```ts
   * // Express - note express.raw, not express.json
   * app.post('/webhooks', express.raw({ type: 'application/json' }), (req, res) => {
   *   const event = duplex.webhooks.constructEvent(
   *     req.body,                       // a Buffer, unparsed
   *     req.header('X-Signature'),
   *     process.env.DUPLEX_WEBHOOK_SECRET,
   *   )
   *
   *   switch (event.type) {
   *     case 'participant.left':
   *       // event.data.identity is typed here
   *       break
   *     case 'recording.completed':
   *       // event.data.storage_key is typed here
   *       break
   *   }
   *
   *   // Answer 2xx fast. Do the work afterwards - we retry on anything else.
   *   res.sendStatus(204)
   * })
   * ```
   *
   * @throws {WebhookSignatureError} if the signature, or its age, does not check out.
   */
  constructEvent(
    body: string | Buffer,
    signatureHeader: string | null | undefined,
    secret: string,
    toleranceSeconds: number = SIGNATURE_TOLERANCE_SECONDS,
  ): DuplexEvent {
    if (typeof signatureHeader !== 'string' || signatureHeader === '') {
      throw new WebhookSignatureError(`Missing the ${SIGNATURE_HEADER} header.`)
    }

    const parsed = parseHeader(signatureHeader)
    if (parsed === null) {
      throw new WebhookSignatureError(
        `Malformed ${SIGNATURE_HEADER}. Expected "t=<unix seconds>,v1=<hex>".`,
      )
    }

    const age = Math.abs(Math.floor(Date.now() / 1000) - parsed.t)
    if (age > toleranceSeconds) {
      throw new WebhookSignatureError(
        `This delivery is ${age}s old, outside the ${toleranceSeconds}s window. Treat it as a replay.`,
      )
    }

    const raw = typeof body === 'string' ? body : body.toString('utf8')
    const expected = this.sign(secret, parsed.t, raw)

    const a = Buffer.from(expected, 'utf8')
    const b = Buffer.from(parsed.v1, 'utf8')
    // Length is checked first because timingSafeEqual throws on a mismatch,
    // and the comparison itself must not leak where the difference is.
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new WebhookSignatureError(
        'Signature does not match. Verify against the raw request body - a parsed and re-serialised body will never match.',
      )
    }

    /* eslint-disable-next-line @typescript-eslint/consistent-type-assertions --
       The signature proves we sent this, so the shape is ours to trust. */
    return JSON.parse(raw) as DuplexEvent
  }
}
