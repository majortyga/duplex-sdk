import { createPrivateKey, sign, type KeyObject } from 'node:crypto'
import { connect } from 'node:http2'
import { z } from 'zod'
import type { PushSender } from './app.js'
import type { CallRow, CallingStore, Device } from './store.js'

const google = 'https://oauth2.googleapis.com/token'
const APNS = 'api.push.apple.com'
const APNS_SANDBOX = 'api.sandbox.push.apple.com'
const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

function jwt(algorithm: 'ES256' | 'RS256', headers: object, claims: object, key: KeyObject) {
  const body = `${b64({ alg: algorithm, ...headers })}.${b64(claims)}`
  const options = algorithm === 'ES256' ? { key, dsaEncoding: 'ieee-p1363' as const } : key
  return `${body}.${sign('sha256', Buffer.from(body), options).toString('base64url')}`
}

export function incomingPayload(call: CallRow, caller: { id: string; displayName: string }) {
  return {
    eventId: call.eventId,
    serverCallId: call.id,
    caller,
    hasVideo: call.type === 'video',
    supportsHolding: false,
    supportsDTMF: false,
    startedAt: new Date(call.startedAt).toISOString(),
  }
}

interface ApnsConfig {
  teamId: string
  keyId: string
  key: string
  bundleId: string
  sandbox: boolean
}
interface FcmConfig {
  projectId: string
  email: string
  key: string
}

function createApns(config: ApnsConfig) {
  const key = createPrivateKey(config.key)
  let cached: { token: string; issued: number } | undefined
  return (device: Device, call: CallRow, payload: object): Promise<'sent' | 'invalid'> => {
    const now = Math.floor(Date.now() / 1_000)
    cached ??= { token: '', issued: 0 }
    if (now - cached.issued >= 45 * 60) {
      cached = {
        token: jwt('ES256', { kid: config.keyId }, { iss: config.teamId, iat: now }, key),
        issued: now,
      }
    }
    return new Promise((resolve, reject) => {
      const client = connect(`https://${config.sandbox ? APNS_SANDBOX : APNS}`)
      const timer = setTimeout(() => client.destroy(new Error('APNs request timed out.')), 8_000)
      client.once('error', reject)
      client.once('close', () => clearTimeout(timer))
      const stream = client.request({
        ':method': 'POST',
        ':path': `/3/device/${encodeURIComponent(device.token)}`,
        authorization: `bearer ${cached?.token ?? ''}`,
        'apns-topic': `${config.bundleId}.voip`,
        'apns-push-type': 'voip',
        'apns-priority': '10',
        'apns-expiration': '0',
        'apns-id': call.eventId,
        'content-type': 'application/json',
      })
      let status: number | undefined
      let response = ''
      stream.setEncoding('utf8')
      stream.on('response', (headers) => {
        status = headers[':status']
      })
      stream.on('data', (part: string) => {
        response += part
      })
      stream.on('error', reject)
      stream.on('end', () => {
        client.close()
        if (status === 200) resolve('sent')
        else if (status === 410 || (status === 400 && /BadDeviceToken/.test(response)))
          resolve('invalid')
        else reject(new Error(`APNs rejected an incoming-call request (${status ?? 'unknown'}).`))
      })
      stream.end(JSON.stringify({ aps: {}, incomingCall: payload }))
    })
  }
}

function createFcm(config: FcmConfig) {
  const key = createPrivateKey(config.key)
  const credentials = z.object({ access_token: z.string(), expires_in: z.number() })
  const failure = z.object({
    error: z.object({
      details: z.array(z.object({ errorCode: z.string().optional() })).optional(),
    }),
  })
  let access: { token: string; expiresAt: number } | undefined
  let authorizing: Promise<string> | undefined

  function authorize() {
    if (access !== undefined && access.expiresAt > Date.now() + 60_000)
      return Promise.resolve(access.token)
    return (authorizing ??= (async () => {
      const now = Math.floor(Date.now() / 1_000)
      const assertion = jwt(
        'RS256',
        { typ: 'JWT' },
        {
          iss: config.email,
          scope: 'https://www.googleapis.com/auth/firebase.messaging',
          aud: google,
          iat: now,
          exp: now + 3_600,
        },
        key,
      )
      const response = await fetch(google, {
        method: 'POST',
        signal: AbortSignal.timeout(8_000),
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }),
      })
      if (!response.ok) throw new Error('FCM credentials were rejected.')
      const token = credentials.parse(await response.json())
      access = { token: token.access_token, expiresAt: Date.now() + token.expires_in * 1_000 }
      return access.token
    })().finally(() => {
      authorizing = undefined
    }))
  }

  return async (
    device: Device,
    call: CallRow,
    payload: object,
    messageType: 'incomingCall' | 'callEnded',
  ) => {
    const token = await authorize()
    const seconds =
      messageType === 'incomingCall' ? Math.floor((call.expiresAt - Date.now()) / 1_000) : 45
    if (seconds < 1) return 'disabled'
    const response = await fetch(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(8_000),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          message: {
            token: device.token,
            data: { messageType, [messageType]: JSON.stringify(payload) },
            android: { priority: 'HIGH', ttl: `${seconds}s` },
          },
        }),
      },
    )
    if (response.ok) return 'sent'
    if (response.status === 401) access = undefined
    const body = failure.safeParse(await response.json().catch(() => null))
    if (
      body.success &&
      body.data.error.details?.some((detail) => detail.errorCode === 'UNREGISTERED')
    )
      return 'invalid'
    throw new Error(`FCM rejected a call request (${response.status}).`)
  }
}

export function createPushSender(
  store: CallingStore,
  apnsConfig?: ApnsConfig,
  fcmConfig?: FcmConfig,
): PushSender {
  const apns = apnsConfig === undefined ? undefined : createApns(apnsConfig)
  const fcm = fcmConfig === undefined ? undefined : createFcm(fcmConfig)
  return async (call, device, eventId) => {
    if (eventId !== undefined) {
      return device.type === 'FCM' && fcm !== undefined
        ? fcm(
            device,
            call,
            {
              eventId,
              serverCallId: call.id,
              reason: call.state === 'accepted' ? 'answeredElsewhere' : 'remoteEnded',
            },
            'callEnded',
          )
        : 'disabled'
    }
    if (call.expiresAt <= Date.now()) return 'disabled'
    const payload = incomingPayload(call, store.contact(call.callerId))
    if (device.type === 'APNS_VOIP') return apns?.(device, call, payload) ?? 'disabled'
    return fcm?.(device, call, payload, 'incomingCall') ?? 'disabled'
  }
}
