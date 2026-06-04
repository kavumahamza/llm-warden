import type { Detection } from './types.js'

/** Replace detection spans with [REDACTED_<ENTITY>] placeholders, right-to-left. */
export function applyRedactions(text: string, detections: Detection[]): string {
  const sorted = [...detections].sort((a, b) => b.start - a.start)
  let out = text
  let lastStart = Infinity
  for (const d of sorted) {
    if (d.end > lastStart) continue // overlap with an already-applied span: skip
    out = `${out.slice(0, d.start)}[REDACTED_${d.entity_type}]${out.slice(d.end)}`
    lastStart = d.start
  }
  return out
}
