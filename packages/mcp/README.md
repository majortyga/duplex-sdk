# @duplex-sdk/mcp

An [MCP](https://modelcontextprotocol.io) server for the Duplex calling API. It lets an
AI assistant read the docs, estimate costs, debug webhooks and errors and, with a key,
create rooms, mint join tokens and manage recordings.

The docs are bundled in the package: searching them needs no key and no network.

## Install

**Claude Code** (skill and tools together):

```
/plugin marketplace add majortyga/duplex-sdk
/plugin install duplex@duplex
```

**Any MCP client:**

```json
{
  "mcpServers": {
    "duplex": { "command": "npx", "args": ["-y", "@duplex-sdk/mcp"] }
  }
}
```

Or `claude mcp add duplex -- npx -y @duplex-sdk/mcp`. Node.js 20+.

## Configuration

Environment variables only, so one block works everywhere.

| Variable                         | Effect                                                                                  |
| -------------------------------- | --------------------------------------------------------------------------------------- |
| `DUPLEX_API_KEY`                 | A secret project key. Start with `sk_test_…`. Without it only docs and cost tools work. |
| `DUPLEX_API_URL`                 | API origin for a self-managed deployment. Default `https://api.duplex.ng`.              |
| `DUPLEX_MCP_READ_ONLY=1`         | Refuse every tool that changes anything.                                                |
| `DUPLEX_MCP_ALLOW_DESTRUCTIVE=1` | Allow `end_room` and `delete_recording_file` (both also need `confirm: true`).          |

The key is never a tool argument, so it cannot appear in a transcript the model wrote.

## Tools

No key: `search_docs`, `read_doc`, `list_docs`, `explain_error`, `get_rates`,
`estimate_cost`, `verify_webhook`.

With a key: `list_rooms`, `get_room`, `create_room`, `create_join_token`,
`start_recording`, `stop_recording`, `list_recordings`, `get_recording`,
`get_recording_download_url`, `get_usage`, `test_storage`, `list_webhook_endpoints`,
and the destructive `end_room` and `delete_recording_file`.

Also: every docs page as a resource (`duplex://docs/{page}`) and three prompts
(`integrate_calling`, `debug_call_problem`, `go_live_checklist`).

## Development

```bash
pnpm --filter @duplex-sdk/mcp docs:bundle   # after editing any guide
pnpm --filter @duplex-sdk/mcp build
pnpm exec vitest run packages/mcp
```

A test fails when the bundled docs, or the skill zip served by the docs portal
(`node scripts/build-skill-zip.mjs`), are stale.

The Claude skill lives in `plugins/duplex/skills/duplex-integration`.
