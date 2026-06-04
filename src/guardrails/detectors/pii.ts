import type { Detection } from '../types.js'
import type { PiiEntityName } from '../../config/schema.js'

interface PatternDef {
  entity: PiiEntityName
  detector: string
  regex: RegExp                              // must use /g
  validate?: (match: string) => boolean      // checksum tier
  score: number
}

function luhn(digits: string): boolean {
  const ds = digits.replace(/[\s-]/g, '')
  let sum = 0
  let dbl = false
  for (let i = ds.length - 1; i >= 0; i--) {
    let d = ds.charCodeAt(i) - 48
    if (dbl) { d *= 2; if (d > 9) d -= 9 }
    sum += d
    dbl = !dbl
  }
  return ds.length >= 13 && sum % 10 === 0
}

function ibanMod97(raw: string): boolean {
  const iban = raw.replace(/\s/g, '').toUpperCase()
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false
  const rearranged = iban.slice(4) + iban.slice(0, 4)
  let rem = 0
  for (const ch of rearranged) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55)
    for (const digit of v) rem = (rem * 10 + (digit.charCodeAt(0) - 48)) % 97
  }
  return rem === 1
}

const PATTERNS: PatternDef[] = [
  { entity: 'EMAIL', detector: 'pii.email', score: 0.95,
    regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { entity: 'CREDIT_CARD', detector: 'pii.credit_card', score: 0.95, validate: luhn,
    regex: /\b(?:\d[ -]?){13,19}\b/g },
  { entity: 'IBAN', detector: 'pii.iban', score: 0.95, validate: ibanMod97,
    regex: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}\b/g },
  { entity: 'US_SSN', detector: 'pii.us_ssn', score: 0.85,
    regex: /\b(?!000|666|9\d{2})\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g },
  { entity: 'PHONE', detector: 'pii.phone', score: 0.7,
    regex: /\+?\d{1,3}[ -]?\(?\d{2,4}\)?(?:[ -]?\d{2,4}){2,4}/g },
  { entity: 'IP_ADDRESS', detector: 'pii.ipv4', score: 0.9,
    regex: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g },
  { entity: 'IP_ADDRESS', detector: 'pii.ipv6', score: 0.9,
    regex: /\b(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\b/g },
  { entity: 'MAC', detector: 'pii.mac', score: 0.9,
    regex: /\b(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}\b/g },
  { entity: 'URL', detector: 'pii.url', score: 0.8,
    regex: /https?:\/\/[^\s"'<>]+/g },
  { entity: 'CRYPTO', detector: 'pii.crypto_eth', score: 0.9,
    regex: /\b0x[0-9a-fA-F]{40}\b/g },
  { entity: 'CRYPTO', detector: 'pii.crypto_btc', score: 0.85,
    regex: /\b(?:bc1[02-9ac-hj-np-z]{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})\b/g },
]

// Order matters for overlap suppression: longer/stricter first (card vs phone).
const PRIORITY: PiiEntityName[] = [
  'EMAIL', 'CREDIT_CARD', 'IBAN', 'US_SSN', 'IP_ADDRESS', 'MAC', 'URL', 'CRYPTO', 'PHONE',
]

export function detectPii(text: string, entities?: PiiEntityName[]): Detection[] {
  const wanted = new Set(entities ?? PRIORITY)
  const all: Detection[] = []
  for (const entity of PRIORITY) {
    if (!wanted.has(entity)) continue
    for (const p of PATTERNS.filter((p) => p.entity === entity)) {
      for (const m of text.matchAll(p.regex)) {
        // Trim trailing separator chars that regex may have consumed (e.g. card patterns
        // include optional [ -]? after each digit, which can eat a trailing space).
        const value = m[0].replace(/[ -]+$/, '')
        if (p.validate && !p.validate(value)) continue
        const start = m.index
        const end = start + value.length
        // suppress matches contained in a higher-priority detection (e.g. phone inside card)
        if (all.some((d) => start >= d.start && end <= d.end)) continue
        all.push({ detector: p.detector, entity_type: entity, start, end, score: p.score })
      }
    }
  }
  return all.sort((a, b) => a.start - b.start)
}
