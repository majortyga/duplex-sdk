import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite'

export interface DemoUser {
  id: string
  displayName: string
  loginCode: string
}
export interface Device {
  id: string
  userId: string
  type: 'APNS_VOIP' | 'FCM'
  token: string
}
export type CallState =
  'preparing' | 'ringing' | 'accepted' | 'declined' | 'cancelled' | 'missed' | 'ended' | 'failed'
export interface CallRow {
  id: string
  eventId: string
  callerId: string
  recipientId: string
  state: CallState
  type: 'audio' | 'video'
  roomId: string | null
  startedAt: number
  expiresAt: number
  acceptedAt: number | null
  answerDevice: string | null
  endedAt: number | null
}

const states = new Set<CallState>([
  'preparing',
  'ringing',
  'accepted',
  'declined',
  'cancelled',
  'missed',
  'ended',
  'failed',
])
function callState(value: SQLOutputValue | undefined): value is CallState {
  for (const state of states) if (state === value) return true
  return false
}
function read(row: Record<string, SQLOutputValue> | undefined): CallRow | undefined {
  if (row === undefined) return undefined
  const { state, type } = row
  if (!callState(state) || (type !== 'audio' && type !== 'video'))
    throw new Error('Malformed call record.')
  return {
    id: String(row.id),
    eventId: String(row.event_id),
    callerId: String(row.caller_id),
    recipientId: String(row.recipient_id),
    state,
    type,
    roomId: typeof row.room_id === 'string' ? row.room_id : null,
    startedAt: Number(row.started_at),
    expiresAt: Number(row.expires_at),
    acceptedAt: typeof row.accepted_at === 'number' ? row.accepted_at : null,
    answerDevice: typeof row.answer_device === 'string' ? row.answer_device : null,
    endedAt: typeof row.ended_at === 'number' ? row.ended_at : null,
  }
}
const hash = (value: string) => createHash('sha256').update(value).digest()

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export function createStore(path: string, directory: DemoUser[], now: () => number = Date.now) {
  const db = new DatabaseSync(path)
  const users = new Map(
    directory.map(({ id, displayName, loginCode }) => [
      id,
      { id, displayName, key: hash(loginCode) },
    ]),
  )
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS sessions (key TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, device_id TEXT);
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL, token TEXT NOT NULL, UNIQUE (type, token)
    );
    CREATE TABLE IF NOT EXISTS calls (
      id TEXT PRIMARY KEY, event_id TEXT NOT NULL UNIQUE, request_id TEXT NOT NULL,
      caller_id TEXT NOT NULL, recipient_id TEXT NOT NULL, type TEXT NOT NULL, state TEXT NOT NULL,
      room_id TEXT UNIQUE, started_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      accepted_at INTEGER, answer_device TEXT, ended_at INTEGER, cleanup_at INTEGER, cleanup_attempts INTEGER NOT NULL DEFAULT 0,
      UNIQUE (caller_id, request_id)
    );
    CREATE INDEX IF NOT EXISTS calls_caller ON calls (caller_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS calls_recipient ON calls (recipient_id, started_at DESC);
    CREATE TABLE IF NOT EXISTS pushes (
      call_id TEXT NOT NULL REFERENCES calls(id), device_id TEXT NOT NULL, due_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, end_event TEXT, PRIMARY KEY (call_id, device_id)
    );
    CREATE TABLE IF NOT EXISTS webhook_events (id TEXT PRIMARY KEY, received_at INTEGER NOT NULL);
  `)

  function transaction<T>(work: () => T): T {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = work()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function contact(id: string) {
    const user = users.get(id)
    if (user === undefined) throw new ApiError(404, 'User not found.')
    return { id: user.id, displayName: user.displayName }
  }

  function get(id: string) {
    return read(db.prepare('SELECT * FROM calls WHERE id = ?').get(id))
  }
  function requireCall(id: string) {
    const call = get(id)
    if (call === undefined) throw new ApiError(404, 'Call not found.')
    return call
  }
  function participant(id: string, userId: string) {
    const call = requireCall(id)
    if (call.callerId !== userId && call.recipientId !== userId)
      throw new ApiError(404, 'Call not found.')
    return call
  }

  function setState(call: CallRow, state: CallState, answerDevice = call.answerDevice) {
    if (state === call.state) return call
    const finished = state !== 'preparing' && state !== 'ringing' && state !== 'accepted'
    const time = now()
    db.prepare(
      `UPDATE calls SET state = ?, accepted_at = ?, answer_device = ?, ended_at = ?, cleanup_at = ? WHERE id = ?`,
    ).run(
      state,
      state === 'accepted' ? time : call.acceptedAt,
      answerDevice,
      finished ? time : null,
      finished && call.roomId !== null ? time : null,
      call.id,
    )
    if (finished || state === 'accepted') {
      db.prepare('DELETE FROM pushes WHERE call_id = ?').run(call.id)
      if (call.roomId !== null)
        db.prepare(
          `INSERT INTO pushes
        SELECT ?, id, ?, 0, ? FROM devices WHERE user_id = ? AND type = 'FCM' AND (? IS NULL OR id <> ?)`,
        ).run(
          call.id,
          time,
          randomUUID(),
          call.recipientId,
          state === 'accepted' ? answerDevice : null,
          answerDevice,
        )
    }
    return requireCall(call.id)
  }

  function expire() {
    return transaction(() =>
      db
        .prepare(
          `SELECT * FROM calls WHERE state IN ('ringing', 'preparing') AND expires_at <= ? LIMIT 200`,
        )
        .all(now())
        .flatMap((row) => {
          const call = read(row)
          return call === undefined
            ? []
            : [setState(call, call.state === 'preparing' ? 'failed' : 'missed')]
        }),
    )
  }

  function available(userId: string) {
    return (
      db
        .prepare(
          `SELECT 1 FROM calls WHERE (caller_id = ? OR recipient_id = ?) AND
      (state = 'accepted' OR (state IN ('preparing', 'ringing') AND expires_at > ?)) LIMIT 1`,
        )
        .get(userId, userId, now()) === undefined
    )
  }

  return {
    now,
    contact,
    get,
    participant,
    expire,
    close: () => db.close(),
    contacts: (userId: string) => [...users.keys()].filter((id) => id !== userId).map(contact),
    login(userId: string, code: string, deviceId?: string) {
      const user = users.get(userId)
      const match = timingSafeEqual(hash(code), user?.key ?? hash('invalid'))
      if (user === undefined || !match) throw new ApiError(401, 'Invalid sign-in credentials.')
      const token = randomBytes(32).toString('base64url')
      const expiresAt = now() + 7 * 86_400_000
      db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now())
      db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(
        hash(token).toString('hex'),
        userId,
        expiresAt,
        deviceId ?? null,
      )
      return { token, expiresAt: new Date(expiresAt).toISOString(), user: contact(userId) }
    },
    authenticate(token: string) {
      const row = db
        .prepare('SELECT user_id, device_id, key FROM sessions WHERE key = ? AND expires_at > ?')
        .get(hash(token).toString('hex'), now())
      const id = row?.user_id
      if (typeof id !== 'string' || !users.has(id))
        throw new ApiError(401, 'Sign in again to continue.')
      return {
        userId: id,
        device: String(row?.device_id ?? row?.key),
        registered: typeof row?.device_id === 'string',
      }
    },
    logout(token: string, userId: string, device: string) {
      transaction(() => {
        db.prepare('DELETE FROM sessions WHERE key = ?').run(hash(token).toString('hex'))
        db.prepare('DELETE FROM devices WHERE id = ? AND user_id = ?').run(device, userId)
      })
    },
    upsertDevice(device: Device) {
      transaction(() => {
        const owner = db.prepare('SELECT user_id FROM devices WHERE id = ?').get(device.id)?.user_id
        if (owner !== undefined && owner !== device.userId)
          throw new ApiError(409, 'This device ID is already registered.')
        db.prepare('DELETE FROM devices WHERE type = ? AND token = ? AND id <> ?').run(
          device.type,
          device.token,
          device.id,
        )
        db.prepare(
          `INSERT INTO devices VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET type = excluded.type, token = excluded.token`,
        ).run(device.id, device.userId, device.type, device.token)
      })
    },
    removeDevice(userId: string, id: string) {
      db.prepare('DELETE FROM devices WHERE id = ? AND user_id = ?').run(id, userId)
    },
    reserve(callerId: string, recipientId: string, type: CallRow['type'], requestId: string) {
      contact(recipientId)
      if (callerId === recipientId) throw new ApiError(400, 'Choose another user.')
      return transaction(() => {
        const found = read(
          db
            .prepare('SELECT * FROM calls WHERE caller_id = ? AND request_id = ?')
            .get(callerId, requestId),
        )
        if (found !== undefined) {
          if (found.recipientId !== recipientId || found.type !== type)
            throw new ApiError(409, 'The request ID is already in use.')
          return found
        }
        if (!available(callerId) || !available(recipientId))
          throw new ApiError(409, 'A participant is busy.')
        const id = randomUUID()
        const startedAt = now()
        db.prepare(
          `INSERT INTO calls (id, event_id, request_id, caller_id, recipient_id, type, state, started_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, 'preparing', ?, ?)`,
        ).run(
          id,
          randomUUID(),
          requestId,
          callerId,
          recipientId,
          type,
          startedAt,
          startedAt + 45_000,
        )
        return requireCall(id)
      })
    },
    pendingRooms() {
      return db
        .prepare(
          `SELECT id FROM calls WHERE state = 'preparing' OR (room_id IS NULL AND state = 'failed' AND started_at > ?) LIMIT 50`,
        )
        .all(now() - 600_000)
        .map((row) => String(row.id))
    },
    roomReady(id: string, roomId: string) {
      return transaction(() => {
        const call = requireCall(id)
        if (call.roomId !== null) return call
        const ready = call.state === 'preparing' && call.expiresAt > now()
        const time = now()
        db.prepare(
          'UPDATE calls SET room_id = ?, state = ?, cleanup_at = ?, ended_at = ? WHERE id = ?',
        ).run(roomId, ready ? 'ringing' : 'failed', ready ? null : time, ready ? null : time, id)
        if (ready)
          db.prepare(
            'INSERT INTO pushes SELECT ?, id, ?, 0, NULL FROM devices WHERE user_id = ?',
          ).run(id, time, call.recipientId)
        return requireCall(id)
      })
    },
    act(
      id: string,
      userId: string,
      action: 'answer' | 'decline' | 'cancel' | 'end',
      device: string,
    ) {
      return transaction(() => {
        const call = participant(id, userId)
        if (
          ((action === 'answer' || action === 'decline') && userId !== call.recipientId) ||
          (action === 'cancel' && userId !== call.callerId)
        )
          throw new ApiError(403, 'This action is unavailable.')
        if (action === 'answer') {
          if (call.state === 'accepted' && call.answerDevice === device) return call
          if (call.state !== 'ringing' || call.expiresAt <= now())
            throw new ApiError(409, 'This invitation is no longer available.')
          return setState(call, 'accepted', device)
        }
        if (call.state === 'accepted' && (action === 'end' || action === 'cancel')) {
          if (userId === call.recipientId && call.answerDevice !== device)
            throw new ApiError(409, 'The call was answered on another device.')
          return setState(call, 'ended')
        }
        if (call.state !== 'ringing' && call.state !== 'preparing') return call
        if (call.expiresAt <= now()) return setState(call, 'missed')
        if (action === 'decline') return setState(call, 'declined')
        if (action === 'cancel' || action === 'end') return setState(call, 'cancelled')
        return call
      })
    },
    active(userId: string) {
      return read(
        db
          .prepare(
            `SELECT * FROM calls WHERE (caller_id = ? OR recipient_id = ?) AND
        (state = 'accepted' OR (state = 'ringing' AND expires_at > ?)) ORDER BY started_at DESC LIMIT 1`,
          )
          .get(userId, userId, now()),
      )
    },
    history(userId: string) {
      return db
        .prepare(
          `SELECT * FROM calls WHERE (caller_id = ? OR recipient_id = ?) AND state <> 'preparing'
        ORDER BY started_at DESC LIMIT 100`,
        )
        .all(userId, userId)
        .flatMap((row) => read(row) ?? [])
    },
    cleanup() {
      return db
        .prepare('SELECT id, room_id, cleanup_attempts FROM calls WHERE cleanup_at <= ? LIMIT 25')
        .all(now())
    },
    cleanupResult(id: string, retryAt: number | null) {
      db.prepare(
        'UPDATE calls SET cleanup_at = ?, cleanup_attempts = cleanup_attempts + 1 WHERE id = ?',
      ).run(retryAt, id)
    },
    pushes() {
      return db
        .prepare(
          `SELECT p.*, d.user_id, d.type, d.token FROM pushes p
        LEFT JOIN devices d ON d.id = p.device_id WHERE p.due_at <= ? LIMIT 50`,
        )
        .all(now())
    },
    pushResult(callId: string, deviceId: string, eventId: string | null, retryAt: number | null) {
      if (retryAt === null)
        db.prepare('DELETE FROM pushes WHERE call_id = ? AND device_id = ? AND end_event IS ?').run(
          callId,
          deviceId,
          eventId,
        )
      else
        db.prepare(
          'UPDATE pushes SET due_at = ?, attempts = attempts + 1 WHERE call_id = ? AND device_id = ? AND end_event IS ?',
        ).run(retryAt, callId, deviceId, eventId)
    },
    invalidToken(device: Device) {
      db.prepare('DELETE FROM devices WHERE id = ? AND user_id = ? AND token = ?').run(
        device.id,
        device.userId,
        device.token,
      )
    },
    webhook(id: string, roomId: string, finished: boolean) {
      return transaction(() => {
        db.prepare('DELETE FROM webhook_events WHERE received_at < ?').run(now() - 86_400_000)
        const seen = db.prepare('INSERT OR IGNORE INTO webhook_events VALUES (?, ?)').run(id, now())
        if (seen.changes === 0 || !finished) return undefined
        const call = read(db.prepare('SELECT * FROM calls WHERE room_id = ?').get(roomId))
        return call === undefined || call.endedAt !== null ? undefined : setState(call, 'ended')
      })
    },
  }
}

export type CallingStore = ReturnType<typeof createStore>
