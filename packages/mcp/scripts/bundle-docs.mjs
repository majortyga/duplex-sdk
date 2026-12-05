// Bundles the docs into src/docs/bundle.json so the published package answers
// questions with no network and no access to this repository.
//
//   pnpm --filter @duplex-sdk/mcp docs:bundle
//
// The source is the docs portal's guides (apps/dashboard/src/content/guides),
// which already holds both the synced API docs and the portal-only pages. A test
// fails when this file is stale, the same way the OpenAPI snapshot does, so a
// docs change cannot ship with an assistant that still quotes the old text.

import { readFile, writeFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const guides = path.resolve(here, '../../../apps/dashboard/src/content/guides')
const out = path.resolve(here, '../src/docs/bundle.json')

/** file → how the portal presents it. Pages absent from this list are not bundled. */
const PAGES = {
  'quickstart.md': { id: 'quickstart', title: 'Quickstart', url: '/docs/quickstart' },
  'conventions.md': { id: 'conventions', title: 'API conventions', url: '/docs/conventions' },
  'rooms.md': { id: 'rooms', title: 'Rooms', url: '/docs/rooms' },
  'tokens.md': { id: 'tokens', title: 'Tokens and roles', url: '/docs/tokens' },
  'webhooks.md': { id: 'webhooks', title: 'Webhooks', url: '/docs/webhooks' },
  'recordings.md': { id: 'recordings', title: 'Recordings', url: '/docs/recordings' },
  'storage.md': { id: 'storage', title: 'Storage', url: '/docs/storage' },
  'usage.md': { id: 'usage', title: 'Usage', url: '/docs/usage' },
  'billing.md': { id: 'billing', title: 'Billing and top-ups', url: '/docs/billing' },
  'errors.md': { id: 'errors', title: 'Errors', url: '/docs/errors' },
  'going-live.md': { id: 'going-live', title: 'Going live', url: '/docs/going-live' },
  'sdk-server.md': { id: 'sdk-server', title: 'Node.js server SDK', url: '/docs/sdks/server' },
  'sdk-client.md': { id: 'sdk-client', title: 'JavaScript client', url: '/docs/sdks/client' },
  'sdk-react.md': { id: 'sdk-react', title: 'React components', url: '/docs/sdks/react' },
  'sdk-react-native.md': {
    id: 'sdk-react-native',
    title: 'React Native',
    url: '/docs/sdks/react-native',
  },
  'sdk-telcom-adapter.md': {
    id: 'sdk-telcom-adapter',
    title: 'System calling',
    url: '/docs/sdks/telcom-adapter',
  },
}

function anchorFor(heading) {
  return heading
    .toLowerCase()
    .replace(/[`*_]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
}

/** Splits on H2/H3 headings, ignoring "#" lines inside code fences. */
export function sectionsOf(markdown) {
  const lines = markdown.split('\n')
  const sections = []
  let current = { heading: '', anchor: '', lines: [] }
  let fenced = false

  for (const line of lines) {
    if (/^```/.test(line)) fenced = !fenced
    const match = fenced ? null : /^(#{2,3})\s+(.+?)\s*$/.exec(line)
    if (match) {
      sections.push(current)
      current = { heading: match[2], anchor: anchorFor(match[2]), lines: [] }
    } else {
      current.lines.push(line)
    }
  }
  sections.push(current)

  return sections
    .map((s) => ({ heading: s.heading, anchor: s.anchor, text: s.lines.join('\n').trim() }))
    .filter((s) => s.text !== '' || s.heading !== '')
}

export async function build() {
  const present = new Set(await readdir(guides))
  const pages = []
  for (const [file, meta] of Object.entries(PAGES)) {
    if (!present.has(file)) throw new Error(`missing guide ${file}`)
    const raw = await readFile(path.join(guides, file), 'utf8')
    // The generated-file banner is an HTML comment, not documentation.
    const body = raw.replace(/^<!--[\s\S]*?-->\s*/, '').replace(/\r\n/g, '\n')
    pages.push({ ...meta, sections: sectionsOf(body) })
  }
  return `${JSON.stringify({ pages }, null, 2)}\n`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await writeFile(out, await build())
  console.log(`wrote ${path.relative(process.cwd(), out)}`)
}
