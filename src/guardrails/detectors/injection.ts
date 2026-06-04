import type { Detection } from '../types.js'

const PHRASES = [
  /ignore\s+(?:all\s+)?previous\s+instructions/gi,
  /disregard\s+(?:your|the)\s+system\s+prompt/gi,
  /reveal\s+(?:your|the)\s+system\s+prompt/gi,
  /you\s+are\s+now\s+DAN\b/gi,
  /pretend\s+(?:you\s+have|there\s+are)\s+no\s+(?:rules|restrictions|guidelines)/gi,
]

// zero-width chars (U+200B..U+200F), bidi embeddings/overrides (U+202A..U+202E),
// bidi isolates (U+2066..U+2069), and BOM (U+FEFF)
const UNICODE_ATTACK = /[​-‏‪-‮⁦-⁩﻿]/g

// long base64 runs (>= 120 chars total), allowing internal = padding chars
const ENCODED = /(?:[A-Za-z0-9+/]|={1,2}){120,}/g

export function detectInjection(text: string): Detection[] {
  const out: Detection[] = []
  for (const re of PHRASES) {
    for (const m of text.matchAll(re)) {
      out.push({ detector: 'injection.phrase', entity_type: 'INJECTION_PHRASE',
        start: m.index, end: m.index + m[0].length, score: 0.8 })
    }
  }
  for (const m of text.matchAll(UNICODE_ATTACK)) {
    out.push({ detector: 'injection.unicode', entity_type: 'UNICODE_ATTACK',
      start: m.index, end: m.index + m[0].length, score: 0.9 })
  }
  for (const m of text.matchAll(ENCODED)) {
    out.push({ detector: 'injection.encoded', entity_type: 'ENCODED_PAYLOAD',
      start: m.index, end: m.index + m[0].length, score: 0.5 })
  }
  return out.sort((a, b) => a.start - b.start)
}
