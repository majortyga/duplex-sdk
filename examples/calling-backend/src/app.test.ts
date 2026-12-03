import { randomUUID } from 'node:crypto'
import { Duplex } from '@duplex-sdk/server'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { createCallingApp } from './app.js'
import { createStore } from './store.js'
import { incomingPayload } from './push.js'

function fixture() {
  let time = Date.now()
  const store = createStore(
    ':memory:',
    ['caller', 'recipient', 'stranger'].map((id) => ({
      id,
      displayName: id,
      loginCode: `fixture-${id}`,
    })),
    () => time,
  )
  const session = (id: string) => store.login(id, `fixture-${id}`).token
  const caller = session('caller'),
    recipient = session('recipient'),
    stranger = session('stranger')
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    if (url.pathname === '/v1/rooms' && method === 'GET') return Response.json({ data: [] })
    if (url.pathname === '/v1/rooms' && method === 'POST') return Response.json({ id: 'room-1' })
    if (url.pathname === '/v1/tokens') {
      const body = JSON.parse(String(init?.body))
      return Response.json({
        token: 'temporary-media-token',
        url: 'wss://media.test',
        room_id: body.room_id,
        identity: body.identity,
      })
    }
    if (url.pathname === '/v1/rooms/room-1' && method === 'DELETE')
      return Response.json({ deleted: true })
    return Response.json({}, { status: 500 })
  })
  const duplex = new Duplex({
    apiKey: 'fixture-api-key',
    baseUrl: 'https://duplex.test',
    fetch: fetcher,
    maxRetries: 1,
  })
  const { app, work } = createCallingApp({ store, duplex, webhookSecret: 'fixture-webhook' })
  const api = request(app)
  const create = async (requestId = randomUUID()) =>
    api
      .post('/calls')
      .auth(caller, { type: 'bearer' })
      .send({ recipientId: 'recipient', requestId, type: 'video' })
  return {
    api,
    store,
    fetcher,
    duplex,
    work,
    caller,
    recipient,
    stranger,
    create,
    advance: (ms: number) => {
      time += ms
    },
  }
}

describe('example calling backend', () => {
  it('reserves once across duplicate requests, authorizes room tokens and persists history', async () => {
    const { api, store, create, caller, recipient, stranger, fetcher, work } = fixture()
    try {
      const requestId = randomUUID()
      const [initial, duplicate] = await Promise.all([create(requestId), create(requestId)])
      expect(initial.status).toBe(201)
      expect(duplicate.body.id).toBe(initial.body.id)
      const call = `/calls/${initial.body.id}`
      expect((await api.get(call).auth(stranger, { type: 'bearer' })).status).toBe(404)
      expect((await api.post(`${call}/answer`).auth(caller, { type: 'bearer' })).status).toBe(403)
      expect((await api.post(`${call}/token`).auth(recipient, { type: 'bearer' })).status).toBe(409)
      expect(
        (await api.post(`${call}/answer`).auth(recipient, { type: 'bearer' })).body.state,
      ).toBe('accepted')
      for (const [token, identity] of [
        [caller, 'caller'],
        [recipient, 'recipient'],
      ] as const) {
        const response = await api
          .post(`${call}/token`)
          .auth(token, { type: 'bearer' })
          .send({ identity: 'third-party' })
        expect(response.body).toEqual({
          token: 'temporary-media-token',
          url: 'wss://media.test',
          roomId: 'room-1',
          identity,
        })
      }
      expect((await api.post(`${call}/end`).auth(caller, { type: 'bearer' })).body.state).toBe(
        'ended',
      )
      expect(
        (await api.get('/calls/history').auth(recipient, { type: 'bearer' })).body[0].state,
      ).toBe('ended')
      await work()
      expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(1)
    } finally {
      store.close()
    }
  })

  it('lets one recipient device win the answer race', async () => {
    const { api, store, create } = fixture()
    try {
      const invitation = await create()
      const path = `/calls/${invitation.body.id}`
      const one = randomUUID(),
        two = randomUUID()
      const login = (device: string) => store.login('recipient', 'fixture-recipient', device).token
      const identity = new Map<string, string>([
        [one, login(one)],
        [two, login(two)],
      ])
      const answer = (device: string) =>
        api
          .post(`${path}/answer`)
          .auth(identity.get(device) ?? '', { type: 'bearer' })
          .set('X-Device-ID', device)
      const responses = await Promise.all([answer(one), answer(two)])
      expect(responses.map((reply) => reply.status).sort()).toEqual([200, 409])
      const loser = responses[0]?.status === 200 ? two : one
      expect(
        (
          await api
            .post(`${path}/token`)
            .auth(identity.get(loser) ?? '', { type: 'bearer' })
            .set('X-Device-ID', loser)
        ).status,
      ).toBe(409)
      expect(
        (
          await api
            .post(`${path}/end`)
            .auth(identity.get(loser) ?? '', { type: 'bearer' })
            .set('X-Device-ID', loser)
        ).status,
      ).toBe(409)
    } finally {
      store.close()
    }
  })

  it('rejects expired invitations and retries failed room cleanup', async () => {
    const { api, store, create, recipient, fetcher, work, advance } = fixture()
    try {
      const invitation = await create()
      advance(46_000)
      expect(
        (await api.post(`/calls/${invitation.body.id}/answer`).auth(recipient, { type: 'bearer' }))
          .status,
      ).toBe(409)
      fetcher.mockResolvedValueOnce(Response.json({}, { status: 503 }))
      await work()
      expect(store.get(invitation.body.id)?.state).toBe('missed')
      advance(1_001)
      await work()
      expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(2)
      expect(store.cleanup()).toEqual([])
    } finally {
      store.close()
    }
  })

  it('checks signed room webhooks and sends only invitation metadata to native push', async () => {
    const { api, duplex, store, create } = fixture()
    try {
      const { body } = await create()
      const call = store.get(body.id)
      if (call === undefined) throw new Error('Missing test invitation.')
      const payload = incomingPayload(call, store.contact(call.callerId))
      expect(Object.keys(payload).sort()).toEqual([
        'caller',
        'eventId',
        'hasVideo',
        'serverCallId',
        'startedAt',
        'supportsDTMF',
        'supportsHolding',
      ])
      const webhook = JSON.stringify({
        id: 'evt_1',
        object: 'event',
        type: 'room.ended',
        created_at: new Date().toISOString(),
        data: { room_id: 'room-1', session_id: 'session', room_name: null },
      })
      const timestamp = Math.floor(Date.now() / 1_000)
      const signature = duplex.webhooks.sign('fixture-webhook', timestamp, webhook)
      const post = (value: string) =>
        api
          .post('/webhooks/duplex')
          .set('X-Signature', `t=${timestamp},v1=${value}`)
          .set('Content-Type', 'application/json')
          .send(webhook)
      expect((await post('invalid')).status).toBe(400)
      expect((await post(signature)).status).toBe(204)
      expect((await post(signature)).status).toBe(204)
      expect(store.get(call.id)?.state).toBe('ended')
    } finally {
      store.close()
    }
  })
})
