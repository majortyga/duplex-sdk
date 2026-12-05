import bundle from './bundle.json' with { type: 'json' }

/**
 * The docs the server answers from: bundled into the package, searched in
 * memory. No network, no index service - a few hundred sections is small enough
 * that a scored scan is instant, and it keeps the server working offline and
 * the answers pinned to the version of the package that shipped them.
 */

export interface DocSection {
  heading: string
  anchor: string
  text: string
}

export interface DocPage {
  id: string
  title: string
  url: string
  sections: DocSection[]
}

export interface SearchHit {
  page: string
  title: string
  /** `page` or `page#anchor`, as `read_doc` accepts it. */
  ref: string
  heading: string
  snippet: string
  /** Site-relative link to the section, e.g. /docs/rooms#create-a-room. */
  path: string
  score: number
}

export const PAGES: readonly DocPage[] = bundle.pages

/** Where a page lives on the public docs site. */
export function pageUrl(page: DocPage, anchor?: string, siteUrl = 'https://api.duplex.ng'): string {
  return `${siteUrl}${page.url}${anchor === undefined || anchor === '' ? '' : `#${anchor}`}`
}

const STOP = new Set([
  'a',
  'an',
  'and',
  'the',
  'to',
  'of',
  'in',
  'on',
  'for',
  'is',
  'it',
  'how',
  'do',
  'i',
  'my',
  'with',
  'what',
  'can',
  'does',
  'be',
])

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((token) => token.length > 1 && !STOP.has(token))
}

/**
 * A window of the section around the first matching term, so a hit shows why it
 * matched instead of the top of a long page.
 */
function snippetOf(text: string, terms: string[]): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const lower = flat.toLowerCase()
  let at = -1
  for (const term of terms) {
    const found = lower.indexOf(term)
    if (found !== -1 && (at === -1 || found < at)) at = found
  }
  const start = Math.max(0, at === -1 ? 0 : at - 80)
  const slice = flat.slice(start, start + 320)
  return `${start > 0 ? '…' : ''}${slice}${start + 320 < flat.length ? '…' : ''}`
}

export function searchDocs(
  query: string,
  limit = 6,
  pages: readonly DocPage[] = PAGES,
): SearchHit[] {
  const terms = tokens(query)
  if (terms.length === 0) return []

  const hits: SearchHit[] = []
  for (const page of pages) {
    for (const section of page.sections) {
      const heading = section.heading.toLowerCase()
      const body = section.text.toLowerCase()
      let score = 0
      let matched = 0
      for (const term of terms) {
        // Whole-word occurrences, so "room" does not score every "bedroom".
        const pattern = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g')
        const inBody = body.match(pattern)?.length ?? 0
        const inHeading = heading.match(pattern)?.length ?? 0
        const inTitle = page.title.toLowerCase().match(pattern)?.length ?? 0
        if (inBody + inHeading + inTitle > 0) matched += 1
        // Diminishing returns on repeats; a heading hit is worth far more than a body hit.
        score += Math.min(inBody, 5) + inHeading * 8 + inTitle * 2
      }
      if (matched === 0) continue
      // Covering more of the query beats repeating one term.
      score *= 1 + matched / terms.length
      hits.push({
        page: page.id,
        title: page.title,
        ref: section.anchor === '' ? page.id : `${page.id}#${section.anchor}`,
        heading: section.heading === '' ? page.title : section.heading,
        snippet: snippetOf(section.text, terms),
        path: `${page.url}${section.anchor === '' ? '' : `#${section.anchor}`}`,
        score: Math.round(score * 10) / 10,
      })
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}

export function findPage(id: string, pages: readonly DocPage[] = PAGES): DocPage | undefined {
  return pages.find((page) => page.id === id)
}

/** Renders a page, or one section of it, back to Markdown. */
export function renderPage(page: DocPage, anchor?: string): string | null {
  if (anchor !== undefined && anchor !== '') {
    const section = page.sections.find((s) => s.anchor === anchor)
    if (section === undefined) return null
    return `## ${section.heading}\n\n${section.text}`
  }
  return page.sections
    .map((s) => (s.heading === '' ? s.text : `## ${s.heading}\n\n${s.text}`))
    .join('\n\n')
}

/** `rooms` or `rooms#create-a-room` → its page and section. */
export function parseRef(ref: string): { id: string; anchor: string | undefined } {
  const hash = ref.indexOf('#')
  return hash === -1
    ? { id: ref, anchor: undefined }
    : { id: ref.slice(0, hash), anchor: ref.slice(hash + 1) }
}
