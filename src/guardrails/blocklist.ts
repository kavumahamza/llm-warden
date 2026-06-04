import type { Detection } from './types.js'

export function detectBlocklist(text: string, terms: readonly string[]): Detection[] {
  const out: Detection[] = []
  const lower = text.toLowerCase()
  for (const term of terms) {
    const needle = term.toLowerCase()
    if (needle.length === 0) continue
    let idx = lower.indexOf(needle)
    while (idx !== -1) {
      out.push({ detector: 'blocklist.term', entity_type: 'BLOCKLISTED_TERM',
        start: idx, end: idx + needle.length, score: 1 })
      idx = lower.indexOf(needle, idx + needle.length)
    }
  }
  return out.sort((a, b) => a.start - b.start)
}
