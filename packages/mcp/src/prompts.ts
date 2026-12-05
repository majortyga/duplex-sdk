import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

/**
 * Prompts: the three jobs people actually bring to an integration, as starting
 * points an assistant can follow. They name the tools rather than restating the
 * docs, so they stay correct when the docs change.
 */

const user = (text: string) => ({
  messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }],
})

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    'integrate_calling',
    {
      title: 'Add Duplex calling to my app',
      description: 'Plan and implement voice or video calling in an existing app.',
      argsSchema: {
        stack: z
          .string()
          .describe('Your backend and client, e.g. "Express + React" or "Django + Flutter"'),
        features: z
          .string()
          .optional()
          .describe('What you need: audio, video, screen share, recording, webhooks…'),
      },
    },
    ({ stack, features }) =>
      user(
        `Add Duplex calling to my app. Stack: ${stack}. Needs: ${features ?? 'voice and video calls'}.\n\n` +
          'Work in this order:\n' +
          '1. read_doc quickstart, then the SDK page for my stack (list_docs shows them).\n' +
          '2. Backend: create a room and mint a token per person with the server SDK. The API key stays on the server, in an environment variable.\n' +
          '3. Client: join with the token using the client or React SDK. Never put an API key in client code.\n' +
          '4. If I need recording or webhooks, read those pages first and verify webhook signatures against the raw body.\n' +
          '5. Use estimate_cost to tell me what my expected usage costs per month.\n' +
          '6. Finish with what I must do myself: create a test key, set DUPLEX_API_KEY, and the go-live checklist (read_doc going-live).\n\n' +
          'Quote endpoint paths and field names from the docs, not from memory.',
      ),
  )

  server.registerPrompt(
    'debug_call_problem',
    {
      title: 'Debug a Duplex problem',
      description: 'Diagnose an API error, a failed recording, or a webhook that will not verify.',
      argsSchema: {
        problem: z.string().describe('What happened: the error code or message, or the symptom'),
      },
    },
    ({ problem }) =>
      user(
        `I have a Duplex problem: ${problem}\n\n` +
          'Diagnose it: if there is an error code, call explain_error. For a webhook signature failure ask me for the raw body, header and secret and use verify_webhook. ' +
          'If an API key is configured, use get_room / get_recording / list_recordings to see the actual state instead of guessing. ' +
          'State the cause, the fix, and whether retrying is safe.',
      ),
  )

  server.registerPrompt(
    'go_live_checklist',
    {
      title: 'Go-live checklist',
      description: 'Check a Duplex integration is ready for production.',
      argsSchema: {},
    },
    () =>
      user(
        'Review my Duplex integration for production. read_doc going-live, then check my code against it: ' +
          'live key only on the server, webhook signatures verified, idempotent handlers, token lifetimes short, ' +
          'recording storage tested (test_storage if a key is set), a spend limit configured. ' +
          'Use estimate_cost for expected volume. List what passes and what to fix, most important first.',
      ),
  )
}
