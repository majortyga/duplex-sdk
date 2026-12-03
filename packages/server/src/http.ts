import { DuplexConnectionError, DuplexError, type ProblemDetails } from './errors.js'

/**
 * The transport. One place that knows about auth, retries and idempotency, so
 * no resource method has to remember any of it.
 *
 * Uses only web-standard globals (`fetch`, `crypto.randomUUID`, `AbortSignal`),
 * so it runs on Node 20+, Bun, Deno, and edge runtimes alike.
 */

export interface ClientOptions {
  /** Your secret key. Server-side only — never ship this to a browser or app. */
  apiKey: string
  /** Override for self-managed or staging deployments. */
  baseUrl?: string
  /** Per-attempt timeout in ms. Default 15000. */
  timeoutMs?: number
  /** Attempts for retryable failures, including the first. Default 3. */
  maxRetries?: number
  /** Longest single wait between attempts, in ms. Default 8000. */
  maxRetryDelayMs?: number
  /** Swap in a custom fetch — a proxy agent, a test double, an instrumented one. */
  fetch?: typeof globalThis.fetch
  /** Appended to the User-Agent, e.g. "acme-backend/2.3". */
  appInfo?: string
}

export interface RequestOptions {
  /**
   * Makes a write safe to retry.
   *
   * The API stores the first response under this key and replays it, so a retry
   * after a timeout returns the original room rather than creating a second
   * one. Generated automatically for POSTs when you do not supply one.
   */
  idempotencyKey?: string
  signal?: AbortSignal
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const DEFAULT_BASE_URL = 'https://api.duplex.ng'
const RETRY_BASE_MS = 250
const SDK_VERSION = '0.2.0'

function isProblem(value: unknown): value is ProblemDetails {
  return typeof value === 'object' && value !== null
}

function query(params: Record<string, unknown> | undefined): string {
  if (params === undefined) {
    return ''
  }
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      search.set(key, String(value))
    }
  }
  const encoded = search.toString()
  return encoded === '' ? '' : `?${encoded}`
}

/** Full jitter. Fixed backoff makes every retrying client collide again. */
function backoffMs(attempt: number, cap: number): number {
  return Math.min(cap, Math.random() * RETRY_BASE_MS * 2 ** attempt)
}

/** `Retry-After` is seconds or an HTTP date; anything else is ignored. */
function retryAfterSeconds(header: string | null): number | null {
  if (header === null) return null
  const seconds = Number(header)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds
  const date = Date.parse(header)
  return Number.isNaN(date) ? null : Math.max(0, (date - Date.now()) / 1000)
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(signal.reason)
      return
    }
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(signal.reason)
      },
      { once: true },
    )
  })
}

function newIdempotencyKey(): string {
  return globalThis.crypto.randomUUID()
}

export class HttpClient {
  private readonly apiKey: string
  private readonly baseUrl: string
  private readonly timeoutMs: number
  private readonly maxRetries: number
  private readonly maxRetryDelayMs: number
  private readonly doFetch: typeof globalThis.fetch
  private readonly userAgent: string

  constructor(options: ClientOptions) {
    if (typeof options.apiKey !== 'string' || options.apiKey === '') {
      throw new TypeError('A Duplex API key is required. Pass { apiKey }.')
    }
    // Caught here rather than at the first 401, because the message a developer
    // needs is "this belongs on your server", not "unauthorized".
    if (options.apiKey.startsWith('pk_')) {
      throw new TypeError(
        'That looks like a publishable key. The server SDK needs a secret key (sk_…), and it must never be sent to a browser.',
      )
    }
    // The single most damaging mistake with this SDK is bundling it into a
    // client. Refuse loudly where we can tell.
    if ('document' in globalThis && !('process' in globalThis)) {
      throw new TypeError(
        '@duplex-sdk/server is running in a browser. It holds your secret key and must only run on your server — mint tokens there and send the client only the token.',
      )
    }

    this.apiKey = options.apiKey
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    this.timeoutMs = options.timeoutMs ?? 15_000
    this.maxRetries = Math.max(1, options.maxRetries ?? 3)
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? 8_000
    this.doFetch = options.fetch ?? globalThis.fetch.bind(globalThis)
    this.userAgent = `@duplex-sdk/server/${SDK_VERSION}${options.appInfo === undefined ? '' : ` ${options.appInfo}`}`
  }

  async request<T>(
    method: HttpMethod,
    path: string,
    init: {
      body?: unknown
      params?: Record<string, unknown>
      options?: RequestOptions
    } = {},
  ): Promise<T> {
    const url = `${this.baseUrl}${path}${query(init.params)}`
    const callerSignal = init.options?.signal

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: 'application/json',
      'User-Agent': this.userAgent,
    }
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    // Every write is retry-safe by default. Doing this per request rather than
    // per attempt is the whole point — the same key has to survive the retry.
    if (method === 'POST') {
      headers['Idempotency-Key'] = init.options?.idempotencyKey ?? newIdempotencyKey()
    }

    // PUT and DELETE are idempotent by definition, GET is safe, and POST
    // carries a key. PATCH is the one write that is not safe to repeat blindly
    // after a connection error, so it is only retried on an explicit status.
    const retryOnConnectionError = method !== 'PATCH'

    let lastError: unknown

    for (let attempt = 0; attempt < this.maxRetries; attempt += 1) {
      const timeout = AbortSignal.timeout(this.timeoutMs)
      const signal = callerSignal === undefined ? timeout : AbortSignal.any([timeout, callerSignal])

      let response: Response
      try {
        response = await this.doFetch(url, {
          method,
          headers,
          signal,
          ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        })
      } catch (error) {
        // The caller aborting is a decision, not a failure to retry around.
        if (callerSignal?.aborted === true) {
          throw error
        }
        lastError = new DuplexConnectionError(
          timeout.aborted
            ? `The Duplex API did not answer within ${this.timeoutMs}ms.`
            : 'Could not reach the Duplex API. Check the network and try again.',
          error,
        )
        if (!retryOnConnectionError) throw lastError
        if (attempt + 1 < this.maxRetries) {
          await sleep(backoffMs(attempt, this.maxRetryDelayMs), callerSignal)
        }
        continue
      }

      if (response.status === 204) {
        /* eslint-disable-next-line @typescript-eslint/consistent-type-assertions --
           A 204 has no body; callers of a void endpoint never read the result. */
        return undefined as T
      }

      const payload: unknown = await response.json().catch(() => null)

      if (response.ok) {
        /* eslint-disable-next-line @typescript-eslint/consistent-type-assertions --
           The I/O boundary. The shape is the published OpenAPI contract. */
        return payload as T
      }

      const error = new DuplexError(
        isProblem(payload) ? payload : {},
        response.status,
        retryAfterSeconds(response.headers.get('retry-after')),
      )

      if (!error.retryable || attempt + 1 >= this.maxRetries) {
        throw error
      }
      lastError = error

      // Honour the server's own estimate when it gives one; it knows when the
      // rate-limit window resets, and guessing earlier just burns an attempt.
      const wait =
        error.retryAfterSeconds === null
          ? backoffMs(attempt, this.maxRetryDelayMs)
          : Math.min(this.maxRetryDelayMs, error.retryAfterSeconds * 1000)
      await sleep(wait, callerSignal)
    }

    throw lastError
  }
}
