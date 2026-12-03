import { fetch } from 'expo/fetch'
import type { CallContact, CallInvitation, TelcomBackend } from '@duplex-sdk/telcom-adapter'

const base = (process.env.EXPO_PUBLIC_CALLING_URL ?? '').replace(/\/+$/, '')
export const enablePush = process.env.EXPO_PUBLIC_ENABLE_VOIP_PUSH === 'true'
export const roomMode = process.env.EXPO_PUBLIC_CALLING_MODE === 'rooms'

export interface Login {
  token: string
  user: CallContact
}
export interface HistoryItem extends CallInvitation {
  durationSeconds: number
  endedAt: string | null
}

export class CallingApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export function createApi(device: string, token?: string) {
  const headers = {
    'X-Device-ID': device,
    ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
  }
  async function request<T>(path: string, method = 'GET', body?: object): Promise<T> {
    if (base === '') throw new Error('Set EXPO_PUBLIC_CALLING_URL to your example backend URL.')
    const abort = new AbortController()
    const timeout = setTimeout(() => abort.abort(), 12_000)
    try {
      const response = await fetch(`${base}${path}`, {
        method,
        signal: abort.signal,
        headers: {
          ...headers,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      if (!response.ok) {
        const data: unknown = await response.json().catch(() => null)
        if (
          data !== null &&
          typeof data === 'object' &&
          'error' in data &&
          typeof data.error === 'string'
        )
          throw new CallingApiError(response.status, data.error)
        throw new CallingApiError(
          response.status,
          `Calling backend returned HTTP ${response.status}.`,
        )
      }
      if (response.status === 204) return JSON.parse('null')
      return await response.json()
    } finally {
      clearTimeout(timeout)
    }
  }
  return { headers, request }
}

export function telcomBackend(token: string, deviceId: string, user: CallContact): TelcomBackend {
  const { request, headers } = createApi(deviceId, token)
  const path = (id: string) => `/calls/${encodeURIComponent(id)}`
  return {
    deviceId,
    enableVoIPPush: enablePush,
    createCall: (body) => request('/calls', 'POST', body),
    getCall: (id) => request(path(id)),
    acceptCall: (id) => request(`${path(id)}/answer`, 'POST'),
    getCredentials: (id) => request(`${path(id)}/token`, 'POST'),
    async declineCall(id) {
      await request(`${path(id)}/decline`, 'POST')
    },
    async cancelCall(id) {
      await request(`${path(id)}/cancel`, 'POST')
    },
    async endCall(id) {
      await request(`${path(id)}/end`, 'POST')
    },
    async registerDevice(device) {
      await request('/devices/voip', 'POST', device)
    },
    async unregisterDevice(id) {
      await request(`/devices/voip/${encodeURIComponent(id)}`, 'DELETE')
    },
    async getIncomingCall() {
      const current = await request<CallInvitation | null>('/calls/active')
      return current?.recipient.id === user.id ? current : null
    },
    subscribeToCall(id, listener) {
      const controller = new AbortController()
      let retry: ReturnType<typeof setTimeout> | undefined
      let attempts = 0
      async function listen() {
        try {
          const response = await fetch(`${base}${path(id)}/events`, {
            headers,
            signal: controller.signal,
          })
          if (response.status === 401 || response.status === 403 || response.status === 404) return
          if (!response.ok || response.body === null) throw new Error('Signaling is unavailable.')
          const reader = response.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''
          try {
            while (!controller.signal.aborted) {
              const result = await reader.read()
              if (result.done) break
              buffer += decoder.decode(result.value, { stream: true })
              for (;;) {
                const boundary = buffer.indexOf('\n\n')
                if (boundary < 0) break
                const event = buffer.slice(0, boundary)
                buffer = buffer.slice(boundary + 2)
                if (event.startsWith('data: ')) {
                  attempts = 0
                  listener(JSON.parse(event.slice(6)))
                }
              }
              if (buffer.length > 65_536) throw new Error('Invalid call event.')
            }
          } finally {
            await reader.cancel().catch(() => undefined)
            reader.releaseLock()
          }
        } catch {
          // The next stream starts with the latest authoritative state.
        }
        if (!controller.signal.aborted)
          retry = setTimeout(
            () => void listen(),
            Math.min(15_000, 500 * 2 ** Math.min(5, attempts++)),
          )
      }
      void listen()
      return () => {
        controller.abort()
        if (retry !== undefined) clearTimeout(retry)
      }
    },
  }
}
