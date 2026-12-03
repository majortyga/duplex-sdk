import { randomUUID } from 'node:crypto'
import { DuplexError, WebhookSignatureError, type Duplex } from '@duplex-sdk/server'
import express, { type Express, type Request, type Response } from 'express'
import { z } from 'zod'
import { ApiError, type CallingStore, type CallRow, type Device } from './store.js'

export type PushSender = (
  call: CallRow,
  device: Device,
  endEvent?: string,
) => Promise<'sent' | 'invalid' | 'disabled'>
type CallingDuplex = Pick<Duplex, 'rooms' | 'tokens' | 'webhooks'>
interface CallingApp {
  app: Express
  work(): Promise<void>
  closeStreams(): void
}
const userKey = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
const loginBody = z.object({ userId: userKey, code: z.string().min(1).max(256) }).strict()
const newCall = z
  .object({
    recipientId: userKey,
    type: z.enum(['audio', 'video']),
    requestId: z.uuid().optional(),
  })
  .strict()
const deviceBody = z
  .object({
    id: z.uuid(),
    type: z.enum(['APNS_VOIP', 'FCM']),
    token: z.string().regex(/^[A-Za-z0-9:_-]{16,4096}$/),
  })
  .strict()
const retryDelay = (attempt: number) => Math.min(120_000, 1_000 * 2 ** Math.min(7, attempt))

export function createCallingApp({
  store,
  duplex,
  sendPush,
  webhookSecret,
  groupRoom,
}: {
  store: CallingStore
  duplex: CallingDuplex
  sendPush?: PushSender
  webhookSecret?: string
  groupRoom?: string
}): CallingApp {
  const app = express()
  const watches = new Map<Response, { id: string; token: string; userId: string }>()
  const provisioning = new Map<string, Promise<CallRow>>()
  const limits = new Map<string, { reset: number; hits: number }>()
  let running: Promise<void> | undefined
  app.disable('x-powered-by')
  app.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    next()
  })

  function limited(key: string, limit: number) {
    const now = store.now()
    const window = limits.get(key)
    if (window !== undefined && window.reset > now) {
      if (++window.hits > limit) throw new ApiError(429, 'Too many requests. Try again shortly.')
    } else {
      if (limits.size >= 10_000) throw new ApiError(429, 'Too many requests. Try again shortly.')
      limits.set(key, { reset: now + 60_000, hits: 1 })
    }
  }

  function serialize(call: CallRow) {
    return {
      id: call.id,
      eventId: call.eventId,
      roomId: call.roomId ?? undefined,
      caller: store.contact(call.callerId),
      recipient: store.contact(call.recipientId),
      type: call.type,
      state: call.state,
      startedAt: new Date(call.startedAt).toISOString(),
      expiresAt: new Date(call.expiresAt).toISOString(),
      endedAt: call.endedAt === null ? null : new Date(call.endedAt).toISOString(),
      durationSeconds:
        call.acceptedAt === null
          ? 0
          : Math.max(0, Math.floor(((call.endedAt ?? store.now()) - call.acceptedAt) / 1_000)),
    }
  }

  function write(res: Response, call: CallRow) {
    const watch = watches.get(res)
    if (watch === undefined) return
    try {
      store.authenticate(watch.token)
    } catch {
      res.end()
      return
    }
    if (!res.write(`data: ${JSON.stringify(serialize(call))}\n\n`)) res.end()
  }

  function broadcast(call: CallRow) {
    for (const [res, watch] of watches) if (watch.id === call.id) write(res, call)
  }

  function provision(id: string) {
    const existing = provisioning.get(id)
    if (existing !== undefined) return existing
    const promise = (async () => {
      const name = `call-${id}`
      let room = (await duplex.rooms.list({ name, status: 'active', limit: 1 })).data[0]
      room ??= await duplex.rooms.create(
        { name, max_participants: 2, empty_timeout_s: 90, record: false },
        { idempotencyKey: id },
      )
      const call = store.roomReady(id, room.id)
      broadcast(call)
      return call
    })().finally(() => provisioning.delete(id))
    provisioning.set(id, promise)
    return promise
  }

  function work() {
    return (running ??= Promise.resolve()
      .then(async () => {
        for (const [key, limit] of limits) if (limit.reset <= store.now()) limits.delete(key)
        for (const call of store.expire()) broadcast(call)
        await Promise.allSettled(store.pendingRooms().map((id) => provision(id)))
        await Promise.allSettled(
          store.cleanup().map(async (row) => {
            const id = String(row.id)
            try {
              await duplex.rooms.end(String(row.room_id))
              store.cleanupResult(id, null)
            } catch (error) {
              const missing = error instanceof DuplexError && error.status === 404
              store.cleanupResult(
                id,
                missing ? null : store.now() + retryDelay(Number(row.cleanup_attempts)),
              )
            }
          }),
        )
        await Promise.allSettled(
          store.pushes().map(async (row) => {
            const callId = String(row.call_id),
              deviceId = String(row.device_id)
            const call = store.get(callId)
            const eventId = typeof row.end_event === 'string' ? row.end_event : null
            if (
              sendPush === undefined ||
              call === undefined ||
              (eventId === null && (call.state !== 'ringing' || call.expiresAt <= store.now())) ||
              row.user_id !== call.recipientId ||
              typeof row.token !== 'string' ||
              (row.type !== 'APNS_VOIP' && row.type !== 'FCM')
            ) {
              store.pushResult(callId, deviceId, eventId, null)
              return
            }
            const device: Device = {
              id: deviceId,
              userId: call.recipientId,
              token: row.token,
              type: row.type,
            }
            try {
              if ((await sendPush(call, device, eventId ?? undefined)) === 'invalid')
                store.invalidToken(device)
              store.pushResult(callId, deviceId, eventId, null)
            } catch {
              const attempts = Number(row.attempts)
              const next = store.now() + retryDelay(attempts)
              store.pushResult(
                callId,
                deviceId,
                eventId,
                (eventId === null ? next < call.expiresAt : attempts < 4) ? next : null,
              )
            }
          }),
        )
        for (const [res, watch] of watches) {
          try {
            store.authenticate(watch.token)
            if (!res.write(': keepalive\n\n')) res.end()
          } catch {
            res.end()
          }
        }
      })
      .finally(() => {
        running = undefined
      }))
  }

  app.post(
    '/webhooks/duplex',
    express.raw({ type: 'application/json', limit: '32kb' }),
    (req, res) => {
      if (webhookSecret === undefined) throw new ApiError(404, 'Not found.')
      if (!Buffer.isBuffer(req.body)) throw new ApiError(400, 'Invalid request.')
      const event = duplex.webhooks.constructEvent(req.body, req.get('X-Signature'), webhookSecret)
      const call = store.webhook(event.id, event.data.room_id, event.type === 'room.ended')
      if (call !== undefined) broadcast(call)
      res.sendStatus(204)
    },
  )
  app.use(express.json({ limit: '8kb' }))
  app.post('/sessions', (req, res) => {
    limited(`login:${req.ip ?? 'unknown'}`, 15)
    const { userId, code } = loginBody.parse(req.body)
    res
      .status(201)
      .json(store.login(userId, code, z.uuid().optional().parse(req.get('X-Device-ID'))))
  })

  function session(req: Request) {
    const token = req.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1]
    if (token === undefined) throw new ApiError(401, 'Sign in to continue.')
    const { userId, device, registered } = store.authenticate(token)
    limited(`api:${userId}`, 180)
    const deviceHeader = req.get('X-Device-ID')
    if (registered && deviceHeader !== device)
      throw new ApiError(403, 'Session device does not match.')
    return { token, userId, device }
  }

  app.delete('/sessions/current', (req, res) => {
    const { token, userId, device } = session(req)
    store.logout(token, userId, device)
    for (const [response, watch] of watches) if (watch.token === token) response.end()
    res.sendStatus(204)
  })
  app.get('/me', (req, res) => res.json(store.contact(session(req).userId)))
  app.get('/users', (req, res) => res.json(store.contacts(session(req).userId)))
  app.post('/devices/voip', (req, res) => {
    const { userId, device } = session(req)
    const body = deviceBody.parse(req.body)
    if (device !== body.id) throw new ApiError(400, 'Device identity does not match.')
    store.upsertDevice({ userId, ...body })
    res.sendStatus(204)
  })
  app.delete('/devices/voip/:id', (req, res) => {
    store.removeDevice(session(req).userId, z.uuid().parse(req.params.id))
    res.sendStatus(204)
  })

  app.post('/calls', async (req, res) => {
    const { userId } = session(req)
    limited(`call:${userId}`, 8)
    const { recipientId, type, requestId } = newCall.parse(req.body)
    const call = store.reserve(userId, recipientId, type, requestId ?? randomUUID())
    const ready = call.state === 'preparing' ? await provision(call.id) : call
    res.status(201).json(serialize(ready))
  })
  app.get('/calls/history', (req, res) =>
    res.json(store.history(session(req).userId).map(serialize)),
  )
  app.get('/calls/active', (req, res) => {
    const call = store.active(session(req).userId)
    res.json(call === undefined ? null : serialize(call))
  })
  app.get('/calls/:id', (req, res) =>
    res.json(serialize(store.participant(req.params.id, session(req).userId))),
  )
  app.get('/calls/:id/events', (req, res) => {
    const { token, userId } = session(req)
    const call = store.participant(req.params.id, userId)
    if (
      watches.size >= 500 ||
      [...watches.values()].filter((watch) => watch.userId === userId).length >= 5
    ) {
      throw new ApiError(429, 'Too many call subscriptions.')
    }
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' }).flushHeaders()
    watches.set(res, { id: call.id, token, userId })
    res.on('close', () => watches.delete(res))
    write(res, call)
  })
  for (const action of ['answer', 'decline', 'cancel', 'end'] as const) {
    app.post(`/calls/:id/${action}`, (req, res) => {
      const { userId, device } = session(req)
      const call = store.act(req.params.id, userId, action, device)
      broadcast(call)
      res.json(serialize(call))
    })
  }

  async function mint(roomId: string, userId: string) {
    const token = await duplex.tokens.create({
      room_id: roomId,
      identity: userId,
      name: store.contact(userId).displayName,
      role: 'publisher',
      ttl_seconds: 120,
    })
    return { token: token.token, url: token.url, identity: token.identity, roomId: token.room_id }
  }
  app.post('/calls/:id/token', async (req, res) => {
    const { userId, device } = session(req)
    const call = store.participant(req.params.id, userId)
    if (call.state !== 'accepted' || call.roomId === null)
      throw new ApiError(409, 'This call has not been accepted.')
    if (call.recipientId === userId && call.answerDevice !== device)
      throw new ApiError(409, 'The call was answered on another device.')
    const credentials = await mint(call.roomId, userId)
    if (store.participant(call.id, userId).state !== 'accepted')
      throw new ApiError(409, 'This call has ended.')
    res.json(credentials)
  })
  app.post('/groups/token', async (req, res) => {
    const { userId } = session(req)
    if (groupRoom === undefined) throw new ApiError(404, 'A group room has not been configured.')
    res.json(await mint(groupRoom, userId))
  })

  app.use((_req, res) => res.status(404).json({ error: 'Not found.' }))
  app.use((error: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    if (res.headersSent) {
      res.end()
      return
    }
    if (error instanceof ApiError) {
      res.status(error.status).json({ error: error.message })
      return
    }
    if (
      error instanceof z.ZodError ||
      error instanceof WebhookSignatureError ||
      error instanceof SyntaxError
    ) {
      res.status(400).json({ error: 'Invalid request.' })
      return
    }
    res.status(503).json({ error: 'Calling service temporarily unavailable.' })
  })
  return {
    app,
    work,
    closeStreams() {
      for (const res of watches.keys()) res.end()
    },
  }
}
