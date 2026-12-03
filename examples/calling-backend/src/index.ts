import { readFileSync } from 'node:fs'
import { Duplex } from '@duplex-sdk/server'
import { z } from 'zod'
import { createCallingApp } from './app.js'
import { createPushSender } from './push.js'
import { createStore } from './store.js'

const env = z
  .object({
    DUPLEX_API_KEY: z.string().min(1),
    DUPLEX_API_URL: z.url(),
    DUPLEX_WEBHOOK_SECRET: z.string().min(1).optional(),
    DUPLEX_GROUP_ROOM_ID: z.string().min(1).optional(),
    CALLING_USERS_FILE: z.string().min(1),
    CALLING_DATABASE: z.string().default('calling.sqlite'),
    CALLING_PORT: z.coerce.number().int().min(1).max(65535).default(4400),
    CALLING_HOST: z.string().default('127.0.0.1'),
    CALLING_APNS_CONFIG: z.string().optional(),
    CALLING_FCM_CONFIG: z.string().optional(),
  })
  .parse(process.env)
const directory = z
  .array(
    z.object({
      id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
      displayName: z.string().min(1).max(80),
      loginCode: z.string().min(32).max(256),
    }),
  )
  .min(2)
  .refine((users) => new Set(users.map(({ id }) => id)).size === users.length)
const apnsConfig = z.object({
  teamId: z.string(),
  keyId: z.string(),
  key: z.string(),
  bundleId: z.string(),
  sandbox: z.boolean(),
})
const fcmConfig = z.object({
  project_id: z.string(),
  client_email: z.email(),
  private_key: z.string(),
})
const json = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'))
const store = createStore(env.CALLING_DATABASE, directory.parse(json(env.CALLING_USERS_FILE)))
const apns =
  env.CALLING_APNS_CONFIG === undefined
    ? undefined
    : apnsConfig.parse(json(env.CALLING_APNS_CONFIG))
const google =
  env.CALLING_FCM_CONFIG === undefined ? undefined : fcmConfig.parse(json(env.CALLING_FCM_CONFIG))
const fcm =
  google === undefined
    ? undefined
    : { projectId: google.project_id, email: google.client_email, key: google.private_key }
const duplex = new Duplex({ apiKey: env.DUPLEX_API_KEY, baseUrl: env.DUPLEX_API_URL })
const { app, work, closeStreams } = createCallingApp({
  store,
  duplex,
  sendPush: createPushSender(store, apns, fcm),
  ...(env.DUPLEX_WEBHOOK_SECRET === undefined ? {} : { webhookSecret: env.DUPLEX_WEBHOOK_SECRET }),
  ...(env.DUPLEX_GROUP_ROOM_ID === undefined ? {} : { groupRoom: env.DUPLEX_GROUP_ROOM_ID }),
})
const server = app.listen(env.CALLING_PORT, env.CALLING_HOST, () =>
  console.info(`Calling example listening on ${env.CALLING_HOST}:${env.CALLING_PORT}`),
)
const run = () => {
  void work().catch(() => console.error('Calling background work will retry.'))
}
const timer = setInterval(run, 2_000)
run()
function shutdown() {
  clearInterval(timer)
  closeStreams()
  server.close(() => {
    void work().finally(() => store.close())
  })
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
