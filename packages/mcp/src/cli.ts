#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createDuplexMcpServer } from './server.js'

/**
 * `npx -y @duplex-sdk/mcp` - the stdio server an AI client launches.
 *
 * Configuration is environment only, so one config block works in every client:
 *
 *   DUPLEX_API_KEY               a secret project key (sk_test_…). Optional: without it
 *                                only the docs and cost tools are available.
 *   DUPLEX_API_URL               API origin for a self-managed deployment
 *   DUPLEX_MCP_READ_ONLY=1       no tool may change anything
 *   DUPLEX_MCP_ALLOW_DESTRUCTIVE=1   allow ending calls and deleting recording files
 *
 * stdout carries the protocol, so nothing here may print to it. Diagnostics go
 * to stderr, and the key is never echoed.
 */

const flag = (name: string) =>
  ['1', 'true', 'yes'].includes((process.env[name] ?? '').toLowerCase())

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  process.stderr.write(
    'duplex-mcp - MCP server for the Duplex calling API\n\n' +
      'Environment:\n' +
      '  DUPLEX_API_KEY                 secret project key (optional; enables live tools)\n' +
      '  DUPLEX_API_URL                 API origin (default https://api.duplex.ng)\n' +
      '  DUPLEX_MCP_READ_ONLY=1         disable every tool that changes anything\n' +
      '  DUPLEX_MCP_ALLOW_DESTRUCTIVE=1 allow ending calls and deleting recording files\n',
  )
  process.exit(0)
}

const apiKey = process.env['DUPLEX_API_KEY'] || undefined
const server = createDuplexMcpServer({
  apiKey,
  baseUrl: process.env['DUPLEX_API_URL'] || undefined,
  readOnly: flag('DUPLEX_MCP_READ_ONLY'),
  allowDestructive: flag('DUPLEX_MCP_ALLOW_DESTRUCTIVE'),
})

await server.connect(new StdioServerTransport())

process.stderr.write(
  `duplex-mcp ready (${apiKey === undefined || apiKey === '' ? 'docs only - set DUPLEX_API_KEY for live tools' : apiKey.startsWith('sk_live_') ? 'LIVE key' : 'test key'})\n`,
)
