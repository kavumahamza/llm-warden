import type { Detection } from './types.js'

/**
 * Replace detection spans with [REDACTED_<ENTITY>] placeholders.
 * Overlapping detections are resolved before applying: earliest start wins,
 * with the longer span winning ties — so an enclosing span always beats
 * a span nested inside it.
 */
export function applyRedactions(text: string, detections: Detection[]): string {
  const candidates = [...detections].sort((a, b) => a.start - b.start || b.end - a.end)
  const accepted: Detection[] = []
  let coveredUpTo = -1
  for (const d of candidates) {
    if (d.start < coveredUpTo) continue // overlaps an accepted span: skip
    accepted.push(d)
    coveredUpTo = d.end
  }
  let out = text
  for (const d of [...accepted].reverse()) {
    out = `${out.slice(0, d.start)}[REDACTED_${d.entity_type}]${out.slice(d.end)}`
  }
  return out
}
