import {
  Duplex,
  DuplexConnectionError,
  DuplexError,
  WebhookSignatureError,
  Webhooks,
} from '@duplex-sdk/server'
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { DEFAULT_RATES, estimate, type Rates } from './cost.js'
import { PAGES, findPage, pageUrl, parseRef, renderPage, searchDocs } from './docs/index.js'
import { registerPrompts } from './prompts.js'

/**
 * The Duplex MCP server.
 *
 * Two halves, deliberately separate:
 *
 *  - **Docs and estimates** need nothing: no key, no network. They answer from
 *    the docs bundled into this package, so an assistant can help someone who
 *    has not signed up yet - which is exactly when integration advice matters.
 *  - **Live tools** act on a project, through the same SDK a backend would use,
 *    with a key from the environment. The key is never a tool argument, so it
 *    cannot end up in a transcript the model wrote.
 *
 * What an assistant can break is bounded by configuration, not by hoping it
 * behaves: `readOnly` removes every write, and deleting a file or ending a call
 * is off unless the operator opts in.
 */

export interface ServerOptions {
  /** A secret project key (`sk_test_…` while building). Absent: docs tools only. */
  apiKey?: string | undefined
  /** Override for a self-managed deployment. */
  baseUrl?: string | undefined
  /** Blocks every tool that changes anything. */
  readOnly?: boolean | undefined
  /** Allows ending a live call and permanently deleting a recording's file. */
  allowDestructive?: boolean | undefined
  /** Test seam: the HTTP implementation for both the SDK and the rates lookup. */
  fetch?: typeof globalThis.fetch | undefined
  version?: string | undefined
}

const DEFAULT_BASE_URL = 'https://api.duplex.ng'

/** The part of `GET /public/rates` this server reads. */
const ratesSchema = z.object({
  monthly_credit_kobo: z.string().optional(),
  rates: z.array(z.object({ unit: z.string(), kobo_per_unit: z.string() })).optional(),
})

const text = (value: unknown): CallToolResult => ({
  content: [
    { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) },
  ],
})

const failure = (message: string): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: message }],
})

type Defined<T> = { [K in keyof T]?: Exclude<T[K], undefined> }

/** Drops `undefined`s so optional tool inputs satisfy `exactOptionalPropertyTypes`. */
function defined<T extends object>(value: T): Defined<T> {
  const out: Defined<T> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) Object.assign(out, { [key]: entry })
  }
  return out
}

/** A failure the assistant can act on: the code, what it means, and the request id for support. */
export function describeError(error: unknown): string {
  if (error instanceof DuplexError) {
    const parts = [`${error.code}: ${error.message}`]
    if (error.requestId !== null) parts.push(`request_id: ${error.requestId}`)
    parts.push('Use explain_error with this code for the documented fix.')
    return parts.join('\n')
  }
  if (error instanceof DuplexConnectionError) {
    return `Could not reach the Duplex API (${error.message}). Check DUPLEX_API_URL and the network.`
  }
  if (error instanceof WebhookSignatureError) {
    return `Signature check failed: ${error.message}`
  }
  return error instanceof Error ? error.message : 'Unexpected error.'
}

export function createDuplexMcpServer(options: ServerOptions = {}): McpServer {
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
  const fetchImpl = options.fetch ?? globalThis.fetch
  const readOnly = options.readOnly === true
  const allowDestructive = options.allowDestructive === true && !readOnly

  const server = new McpServer(
    { name: 'duplex', version: options.version ?? '0.1.0' },
    {
      instructions:
        'Duplex is a voice and video calling API. Use search_docs / read_doc before writing integration code: ' +
        'the docs are the source of truth for endpoints, fields and error codes. Never put an API key in ' +
        'browser or mobile code - a server mints a short-lived token per person (create_join_token). ' +
        'Prices are in naira (kobo per participant-minute); use estimate_cost rather than doing the arithmetic.',
    },
  )

  const webhooks = new Webhooks()

  // ── the live client, made on first use ──────────────────────────────────────
  let client: Duplex | null = null
  function duplex(): Duplex {
    if (options.apiKey === undefined || options.apiKey === '') {
      throw new Error(
        'No API key. Set DUPLEX_API_KEY in the MCP server configuration to a secret project key ' +
          '(sk_test_… while you build), then restart the server. Docs and cost tools work without one.',
      )
    }
    client ??= new Duplex({
      apiKey: options.apiKey,
      baseUrl,
      appInfo: 'duplex-mcp',
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    })
    return client
  }

  /** Wraps a live tool: errors become results the model can read and act on. */
  function live<A>(
    handler: (args: A, api: Duplex) => Promise<unknown>,
    kind: 'read' | 'write' | 'destructive' = 'read',
  ): (args: A) => Promise<CallToolResult> {
    return async (args) => {
      if (kind !== 'read' && readOnly) {
        return failure(
          'This server is in read-only mode (DUPLEX_MCP_READ_ONLY), so it cannot change anything.',
        )
      }
      if (kind === 'destructive' && !allowDestructive) {
        return failure(
          'Destructive tools are disabled. The person who runs this server must set ' +
            'DUPLEX_MCP_ALLOW_DESTRUCTIVE=1 to allow ending calls and deleting recording files. ' +
            'Do not try to work around this; tell the user what you wanted to do and why.',
        )
      }
      try {
        return text(await handler(args, duplex()))
      } catch (error) {
        return failure(describeError(error))
      }
    }
  }

  // ── rates, cached, with the built-in defaults as the floor ──────────────────
  let cached: { at: number; rates: Rates } | null = null
  async function currentRates(): Promise<Rates> {
    if (cached !== null && Date.now() - cached.at < 5 * 60_000) return cached.rates
    try {
      const response = await fetchImpl(`${baseUrl}/public/rates`, {
        signal: AbortSignal.timeout(4_000),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const body = ratesSchema.parse(await response.json())
      const rate = (unit: string) => body.rates?.find((r) => r.unit === unit)?.kobo_per_unit
      const rates: Rates = {
        audio: rate('audio_participant_minutes') ?? DEFAULT_RATES.audio,
        video: rate('video_participant_minutes') ?? DEFAULT_RATES.video,
        recording: rate('recording_minutes') ?? DEFAULT_RATES.recording,
        monthlyCredit: body.monthly_credit_kobo ?? DEFAULT_RATES.monthlyCredit,
        fallback: false,
      }
      cached = { at: Date.now(), rates }
      return rates
    } catch {
      return DEFAULT_RATES
    }
  }

  // ═══ docs and estimates (no key) ═════════════════════════════════════════════

  server.registerTool(
    'search_docs',
    {
      title: 'Search the Duplex docs',
      description:
        'Search the bundled Duplex documentation (API, SDKs, webhooks, recordings, billing, errors). ' +
        'Returns the best matching sections with a snippet and a `ref` to pass to read_doc.',
      inputSchema: {
        query: z.string().min(2).describe('What you want to know, e.g. "verify webhook signature"'),
        limit: z.number().int().min(1).max(15).optional().describe('Results to return (default 6)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, limit }) => {
      const hits = searchDocs(query, limit ?? 6)
      if (hits.length === 0) {
        return text(
          `No matches for "${query}". Try fewer or different words, or call list_docs to see every page.`,
        )
      }
      return text(
        hits.map((hit) => ({
          ref: hit.ref,
          page: hit.title,
          section: hit.heading,
          snippet: hit.snippet,
          url: `${baseUrl}${hit.path}`,
        })),
      )
    },
  )

  server.registerTool(
    'list_docs',
    {
      title: 'List the docs pages',
      description: 'Every documentation page, with its id and the sections inside it.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () =>
      text(
        PAGES.map((page) => ({
          id: page.id,
          title: page.title,
          sections: page.sections.filter((s) => s.heading !== '').map((s) => s.anchor),
        })),
      ),
  )

  server.registerTool(
    'read_doc',
    {
      title: 'Read a docs page or section',
      description:
        'Read a page (`rooms`) or one section of it (`rooms#create-a-room`) as Markdown. ' +
        'Prefer a section: pages can be long. Refs come from search_docs and list_docs.',
      inputSchema: { ref: z.string().min(1).describe('A page id, or page#section') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ ref }) => {
      const { id, anchor } = parseRef(ref)
      const page = findPage(id)
      if (page === undefined) {
        return failure(`No page "${id}". Pages: ${PAGES.map((p) => p.id).join(', ')}.`)
      }
      const body = renderPage(page, anchor)
      if (body === null) {
        return failure(
          `No section "${anchor}" on ${id}. Sections: ${page.sections
            .filter((s) => s.heading !== '')
            .map((s) => s.anchor)
            .join(', ')}.`,
        )
      }
      return text(`${body}\n\nSource: ${pageUrl(page, anchor, baseUrl)}`)
    },
  )

  server.registerTool(
    'explain_error',
    {
      title: 'Explain an API error code',
      description:
        'What a Duplex error code means, what to do about it, and whether to retry. ' +
        'Pass the `code` from an error response (e.g. `insufficient_balance`).',
      inputSchema: { code: z.string().min(2).describe('The error `code`, e.g. room_not_found') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ code }) => {
      const wanted = code.trim().replace(/`/g, '')
      const errors = findPage('errors')
      const rows =
        errors?.sections.flatMap((section) =>
          section.text
            .split('\n')
            .filter((line) => line.includes(`\`${wanted}\``))
            .map((line) => ({ section: section.heading, row: line.trim() })),
        ) ?? []
      const elsewhere = searchDocs(wanted, 3).filter((hit) => hit.page !== 'errors')
      if (rows.length === 0 && elsewhere.length === 0) {
        return failure(
          `"${wanted}" is not a documented error code. Use read_doc errors to see the catalogue.`,
        )
      }
      return text({
        code: wanted,
        catalogue: rows,
        see_also: elsewhere.map((hit) => ({ ref: hit.ref, snippet: hit.snippet })),
        retry_guidance: 'See read_doc errors#what-to-retry for which codes are safe to retry.',
      })
    },
  )

  server.registerTool(
    'get_rates',
    {
      title: 'Current rates',
      description:
        'What Duplex charges, in kobo (1 naira = 100 kobo): audio and video per participant-minute, ' +
        'recording per minute of the room, and the free monthly credit.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => {
      const rates = await currentRates()
      return text({
        currency: 'NGN',
        audio_kobo_per_participant_minute: rates.audio,
        video_kobo_per_participant_minute: rates.video,
        recording_kobo_per_room_minute: rates.recording,
        monthly_free_credit_kobo: rates.monthlyCredit,
        source: rates.fallback ? 'built-in defaults (live rates unreachable)' : 'live',
      })
    },
  )

  server.registerTool(
    'estimate_cost',
    {
      title: 'Estimate a monthly bill',
      description:
        'Estimate what a calling workload costs per month in naira, after the free monthly credit. ' +
        'Billing is per participant-minute; recording adds a per-minute charge for the whole room.',
      inputSchema: {
        participants: z.number().int().min(1).max(16).describe('People on each call'),
        minutes_per_call: z.number().min(1).max(1440).describe('Average call length in minutes'),
        calls_per_month: z.number().int().min(1).max(10_000_000).describe('Calls in a month'),
        video: z.boolean().optional().describe('Camera on (video rate). Default false = audio'),
        recording: z.boolean().optional().describe('Record the calls. Default false'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      const rates = await currentRates()
      return text(
        estimate(
          {
            participants: args.participants,
            minutes: Math.ceil(args.minutes_per_call),
            calls: args.calls_per_month,
            video: args.video === true,
            recording: args.recording === true,
          },
          rates,
        ),
      )
    },
  )

  server.registerTool(
    'verify_webhook',
    {
      title: 'Verify a webhook signature',
      description:
        'Check an `X-Signature` header against a raw request body and a webhook secret, locally - ' +
        'nothing is sent anywhere. Use it to debug "signature failed" problems. Pass the body ' +
        'exactly as received: re-serialised JSON will not verify.',
      inputSchema: {
        body: z.string().describe('The raw request body, byte for byte'),
        signature_header: z.string().describe('The X-Signature header value'),
        secret: z.string().min(8).describe('The endpoint signing secret (whsec_…)'),
        tolerance_seconds: z.number().int().min(1).max(3600).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ body, signature_header, secret, tolerance_seconds }) => {
      try {
        const event = webhooks.constructEvent(
          body,
          signature_header,
          secret,
          ...(tolerance_seconds === undefined ? [] : [tolerance_seconds]),
        )
        return text({ valid: true, type: event.type, id: event.id })
      } catch (error) {
        return text({ valid: false, reason: describeError(error) })
      }
    },
  )

  // ═══ live tools (need a key) ═════════════════════════════════════════════════

  const roomStatus = z.enum(['active', 'ended'])
  const recordingOptions = z
    .object({
      format: z.enum(['m4a', 'ogg', 'mp3']).optional(),
      quality: z.enum(['voice', 'standard', 'high', 'studio']).optional(),
    })
    .optional()
    .describe('Audio options; omitted fields use the project defaults')

  server.registerTool(
    'list_rooms',
    {
      title: 'List rooms',
      description: 'Rooms in the project, newest first. Filter by status or exact name.',
      inputSchema: {
        status: roomStatus.optional(),
        name: z.string().optional().describe('Exact room name'),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    live(({ status, name, limit }, api) => api.rooms.list(defined({ status, name, limit }))),
  )

  server.registerTool(
    'create_room',
    {
      title: 'Create a room',
      description:
        'Create a room. Names must be unique among active rooms. Setting `record: true` arms audio ' +
        'recording (billed per minute extra). Returns the room; mint a token per person with create_join_token.',
      inputSchema: {
        name: z.string().min(1).max(128),
        max_participants: z.number().int().min(1).max(16).optional(),
        empty_timeout_s: z.number().int().min(0).max(86_400).optional(),
        record: z.boolean().optional(),
        recording: recordingOptions,
        metadata: z.record(z.string(), z.unknown()).optional().describe('Echoed back on webhooks'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    live(
      ({ recording, ...rest }, api) =>
        api.rooms.create({
          ...defined(rest),
          name: rest.name,
          ...(recording === undefined ? {} : { recording: defined(recording) }),
        }),
      'write',
    ),
  )

  server.registerTool(
    'get_room',
    {
      title: 'Get a room and who is in it',
      description: 'A room by id, with the people currently connected.',
      inputSchema: { room_id: z.string().min(1) },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    live(async ({ room_id }, api) => ({
      room: await api.rooms.get(room_id),
      participants: (await api.rooms.listParticipants(room_id)).data,
    })),
  )

  server.registerTool(
    'end_room',
    {
      title: 'End a room',
      description:
        'Ends the call for everyone in it, immediately. Cannot be undone. Disabled unless the ' +
        'server was started with DUPLEX_MCP_ALLOW_DESTRUCTIVE=1.',
      inputSchema: {
        room_id: z.string().min(1),
        confirm: z
          .literal(true)
          .describe('Must be true: you have the user’s go-ahead to end this call'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    live(({ room_id }, api) => api.rooms.end(room_id), 'destructive'),
  )

  server.registerTool(
    'create_join_token',
    {
      title: 'Mint a join token',
      description:
        'Mint a short-lived token that lets one person join one room. Hand `token` and `url` to ' +
        'that person’s app - never an API key. Roles: publisher (talk), subscriber (listen only), moderator.',
      inputSchema: {
        room_id: z.string().min(1),
        identity: z
          .string()
          .min(1)
          .describe('Your id for this person; shows on webhooks and usage'),
        name: z.string().optional().describe('Display name'),
        role: z.enum(['publisher', 'subscriber', 'moderator']).optional(),
        screen_share: z.boolean().optional(),
        ttl_seconds: z.number().int().min(30).max(3600).optional().describe('Default 600'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    live(
      (args, api) =>
        api.tokens.create({ ...defined(args), room_id: args.room_id, identity: args.identity }),
      'write',
    ),
  )

  server.registerTool(
    'start_recording',
    {
      title: 'Start recording a live room',
      description:
        'Start recording a call that is already running (audio only, whole room mixed). Billed per ' +
        'minute on top of participant-minutes. Stop it with stop_recording.',
      inputSchema: { room_id: z.string().min(1), options: recordingOptions },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    live(
      ({ room_id, options: recording }, api) =>
        api.rooms.startRecording(room_id, defined(recording ?? {})),
      'write',
    ),
  )

  server.registerTool(
    'stop_recording',
    {
      title: 'Stop a recording',
      description:
        'Stop a recording that is being captured. The file uploads afterwards; wait for status "completed". Does not delete anything.',
      inputSchema: { recording_id: z.string().min(1) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    live(({ recording_id }, api) => api.recordings.stop(recording_id), 'write'),
  )

  server.registerTool(
    'list_recordings',
    {
      title: 'List recordings',
      description: 'Recordings in the project, newest first. Deleted recordings are not listed.',
      inputSchema: {
        room_id: z.string().optional(),
        status: z.enum(['starting', 'active', 'completed', 'failed', 'aborted']).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    live(({ room_id, status, limit }, api) =>
      api.recordings.list(defined({ room_id, status, limit })),
    ),
  )

  server.registerTool(
    'get_recording',
    {
      title: 'Get a recording',
      description:
        'A recording by id. Only status "completed" means the file exists. `deleted_at` is set once its file was permanently deleted.',
      inputSchema: { recording_id: z.string().min(1) },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    live(({ recording_id }, api) => api.recordings.get(recording_id)),
  )

  server.registerTool(
    'get_recording_download_url',
    {
      title: 'Get a signed download link',
      description:
        'A short-lived signed URL to a completed recording. Anyone holding it can fetch the file until it expires: ' +
        'do not paste it into code, commits or logs.',
      inputSchema: {
        recording_id: z.string().min(1),
        expires_in_seconds: z
          .number()
          .int()
          .min(30)
          .max(604_800)
          .optional()
          .describe('Default 900'),
        download: z.boolean().optional().describe('Save-as link instead of play-in-place'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    live(({ recording_id, expires_in_seconds, download }, api) =>
      api.recordings.downloadUrl(recording_id, defined({ expires_in_seconds, download })),
    ),
  )

  server.registerTool(
    'delete_recording_file',
    {
      title: 'Permanently delete a recording’s file',
      description:
        'Permanently deletes the audio file from the bucket it was written to (the project’s own or ours). ' +
        'IRREVERSIBLE. The record is kept with deleted_at set. Disabled unless the server was started with ' +
        'DUPLEX_MCP_ALLOW_DESTRUCTIVE=1. Only call after the user has named this recording and confirmed.',
      inputSchema: {
        recording_id: z.string().min(1),
        confirm: z
          .literal(true)
          .describe('Must be true: the user confirmed this permanent deletion'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    live(({ recording_id }, api) => api.recordings.deleteFile(recording_id), 'destructive'),
  )

  server.registerTool(
    'get_usage',
    {
      title: 'Usage and spend',
      description:
        'Usage lines for a date range (UTC, inclusive; default: this month so far), in participant-minutes with kobo amounts as strings.',
      inputSchema: {
        start_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        end_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        unit: z
          .enum([
            'audio_participant_minutes',
            'video_participant_minutes',
            'recording_minutes',
            'egress_gb',
          ])
          .optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    live(({ start_date, end_date, unit }, api) =>
      api.usage.summary(defined({ start_date, end_date, unit })),
    ),
  )

  server.registerTool(
    'test_storage',
    {
      title: 'Test the recording bucket',
      description:
        'Writes and removes a tiny object to prove the project’s recording storage accepts uploads. Run after changing storage credentials.',
      inputSchema: {},
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    live((_args, api) => api.storage.test(), 'write'),
  )

  server.registerTool(
    'list_webhook_endpoints',
    {
      title: 'List webhook endpoints',
      description: 'The project’s webhook endpoints and their status. Secrets are never returned.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    live((_args, api) => api.webhookEndpoints.list()),
  )

  // ═══ resources and prompts ═══════════════════════════════════════════════════

  server.registerResource(
    'docs',
    new ResourceTemplate('duplex://docs/{page}', {
      list: async () => ({
        resources: PAGES.map((page) => ({
          uri: `duplex://docs/${page.id}`,
          name: page.title,
          mimeType: 'text/markdown',
        })),
      }),
    }),
    { title: 'Duplex documentation', mimeType: 'text/markdown' },
    async (uri, { page: id }) => {
      const page = findPage(String(id))
      const body = page === undefined ? null : renderPage(page)
      if (page === undefined || body === null) throw new Error(`No docs page "${String(id)}".`)
      return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text: body }] }
    },
  )

  registerPrompts(server)

  return server
}
