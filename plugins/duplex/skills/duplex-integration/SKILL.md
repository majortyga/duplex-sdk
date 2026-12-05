---
name: duplex-integration
description: Integrate Duplex voice and video calling into an app, and answer questions about the Duplex API. Use when the user wants to add calls, rooms, join tokens, screen sharing, call recording, webhooks or usage billing with Duplex (@duplex-sdk packages), mentions Duplex, a `sk_test_` or `sk_live_` key, or asks what calling would cost in naira.
---

# Duplex integration

Duplex is a calling API: your **server** creates a room and mints a short-lived
**token** for each person, and your **app** joins with that token. The API key
never leaves the server. Every integration is a variation on that shape.

## Source of truth

Do not write endpoint paths, field names or error codes from memory. The docs
move faster than your training data.

- If the `duplex` MCP server is connected, use it: `search_docs`, `read_doc`
  (prefer one section, `rooms#create-a-room`, over a whole page), `explain_error`,
  `estimate_cost`, `get_rates`, `verify_webhook`. It answers from docs bundled
  with the package, so it works offline and needs no API key.
- If it is not connected, tell the user once that `claude mcp add duplex -- npx -y @duplex-sdk/mcp`
  (or the plugin) gives you the live docs, then continue from the references
  below and say where you are relying on them rather than the docs.

## The four rules

1. **The API key is server-only.** `sk_test_…` / `sk_live_…` belong in an
   environment variable on a backend. Never in browser code, a mobile bundle, a
   repo, a log or a chat. If you see one in client code, fix it first.
2. **Authorise before you mint.** A token is a key to a room. Check that the
   signed-in user may join _this_ conversation, then mint. Tokens are short-lived
   (default 10 minutes, max 1 hour); mint when the person taps "join", not at page load.
3. **POSTs you may retry carry an `Idempotency-Key`.** A retry must not create a
   second room or second recording.
4. **Branch on `code`, never on `detail`.** Errors are RFC 9457 problems with a
   stable `code`. `429` and `502` retry with backoff; other 4xx do not.

## Work in this order

1. **Find out the stack and the need.** Backend language and framework, client
   (web, React, React Native, other), and which of: audio, video, screen share,
   recording, webhooks. Ask only what you cannot see in the repository.
2. **Read the quickstart and the SDK page for the stack** (`read_doc quickstart`,
   `read_doc sdk-server`, then `sdk-react` / `sdk-client` / `sdk-react-native`).
   Non-Node backends use the REST API directly: `read_doc conventions`.
3. **Backend first.** One endpoint that authorises the user, gets-or-creates the
   room, and returns `{ token, url }`. See `references/backend.md`.
4. **Client second.** Join with `token` and `url`; render tiles; handle leave and
   errors. See `references/clients.md`.
5. **Webhooks if the app needs to know what happened** (billing your own
   customer, a call log, recording ready). Verify against the raw body. See
   `references/webhooks-and-recordings.md`.
6. **Cost.** Run `estimate_cost` for the user's expected volume and say the
   result in naira, including the free monthly credit. Do not do the arithmetic yourself.
7. **Verify.** With a test key and the MCP live tools: `create_room`,
   `create_join_token`, then `get_room`. Or a curl from `references/backend.md`.
8. **Hand over what only they can do**: create the test key in the console,
   set `DUPLEX_API_KEY`, register the webhook endpoint, and work through
   `read_doc going-live` before switching to a live key.

## Using the live MCP tools safely

- Start with a **test key**. A `LIVE key` banner on the server's stderr means real money.
- `end_room` and `delete_recording_file` are off unless the operator set
  `DUPLEX_MCP_ALLOW_DESTRUCTIVE=1`, and both need `confirm: true`. Deleting a
  recording's file is permanent, from the user's own bucket or ours. Name the
  recording to the user and get a clear yes first; never batch deletions.
- If a tool says it is disabled or read-only, that is the operator's decision.
  Say what you wanted to do and why. Do not look for another way around it.
- Treat signed download URLs as secrets: do not paste them into code or commits.

## Billing in two lines

Calls are billed per participant-minute (audio and video at different rates);
recording adds a per-minute charge for the whole room; every organisation gets a
free monthly credit that is spent first. Rates and the credit are set by the
operator and can change, so call `get_rates` instead of quoting numbers.

## When something is wrong

`references/troubleshooting.md` maps symptoms to causes. For an error code, call
`explain_error`. For a webhook that will not verify, ask for the raw body, the
`X-Signature` header and the secret, and call `verify_webhook`.
