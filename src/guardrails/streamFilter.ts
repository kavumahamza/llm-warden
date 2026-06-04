import type { Check, Detection } from './types.js'
import { applyRedactions } from './redact.js'

const MAX_HOLD = 256   // hard cap on held text
const TAIL_HOLD = 64   // always hold at least this much unless capped or flushed

export interface PushResult {
  text: string          // safe, redacted text ready to emit
  blocked: boolean      // a block-action check fired
  detections: Detection[]
}

/**
 * Boundary-buffered stream redactor.
 *
 * Invariant: emission depends only on the cumulative buffer content, never on
 * chunking. Each push appends to the RAW buffer, rescans the entire unreleased
 * raw buffer, redacts, then releases everything up to the last whitespace at
 * least TAIL_HOLD chars from the end of the REDACTED text (or up to MAX_HOLD
 * overflow). The raw buffer is trimmed by the equivalent raw offset so new
 * raw chars always arrive into raw context — preventing premature redaction of
 * partial matches that would strand trailing chars.
 */
export class StreamFilter {
  /** Raw (un-redacted) unreleased text. */
  private buf = ''
  private allDetections: Detection[] = []

  constructor(private checks: Check[]) {}

  push(text: string): PushResult {
    this.buf += text
    return this.release(false)
  }

  flush(): PushResult {
    return this.release(true)
  }

  get detections(): Detection[] {
    return this.allDetections
  }

  private release(final: boolean): PushResult {
    // 1. scan the whole raw unreleased buffer
    const found: Detection[] = []
    let blocked = false
    for (const check of this.checks) {
      const ds = check.run(this.buf)
      if (ds.length === 0) continue
      found.push(...ds)
      if (check.action === 'block') blocked = true
    }
    if (blocked) {
      this.allDetections.push(...found)
      return { text: '', blocked: true, detections: found }
    }

    // 2. redact the entire raw buffer to find what the output looks like
    const redacted = applyRedactions(this.buf, found)

    // 3. choose the release cut point on the *redacted* text
    let redactedCut: number
    if (final) {
      redactedCut = redacted.length
    } else if (redacted.length <= TAIL_HOLD) {
      redactedCut = 0
    } else {
      const limit = redacted.length - TAIL_HOLD
      const ws = redacted.lastIndexOf(' ', limit)
      redactedCut = ws > 0 ? ws + 1 : (redacted.length > MAX_HOLD ? limit : 0)
    }

    if (redactedCut === 0) {
      // Nothing to release; keep raw buf as-is
      this.allDetections.push(...found)
      return { text: '', blocked: false, detections: found }
    }

    // 4. map redactedCut back to raw buf offset, clamping down to placeholder
    //    boundaries so emit and buf-trim are always consistent.
    //    accepted = the detections actually applied by applyRedactions (greedy, no-overlap).
    const accepted = resolveAccepted(found)
    const { redactedCut: clampedRedactedCut, rawCut } = computeConsistentCut(redactedCut, accepted)

    if (clampedRedactedCut === 0) {
      // Clamping pushed the cut all the way back (placeholder at the very start of the cut
      // window); nothing to release this push — forward progress is guaranteed because the
      // placeholder region will eventually move > TAIL_HOLD from the live edge.
      this.allDetections.push(...found)
      return { text: '', blocked: false, detections: found }
    }

    // 5. emit the redacted slice, keep raw remainder
    const out = redacted.slice(0, clampedRedactedCut)
    this.buf = this.buf.slice(rawCut)
    this.allDetections.push(...found)
    return { text: out, blocked: false, detections: found }
  }
}

/**
 * Replicate the overlap-resolution logic from applyRedactions to get the set
 * of detections that were actually applied (greedy earliest-start/longest).
 */
function resolveAccepted(detections: Detection[]): Detection[] {
  const candidates = [...detections].sort((a, b) => a.start - b.start || b.end - a.end)
  const accepted: Detection[] = []
  let coveredUpTo = -1
  for (const d of candidates) {
    if (d.start < coveredUpTo) continue
    accepted.push(d)
    coveredUpTo = d.end
  }
  return accepted
}

/**
 * Compute a consistent {redactedCut, rawCut} pair such that neither value
 * lands inside a placeholder's redacted span.
 *
 * If the proposed `redactedCut` falls strictly inside a placeholder at
 * redacted [pStart, pEnd), we clamp it DOWN to `pStart` (hold the whole
 * entity) and set rawCut to that detection's raw start — so the emitted
 * redacted slice ends cleanly before the placeholder and the raw buffer is
 * trimmed to exactly the same logical boundary.
 *
 * Walking through accepted detections piecewise:
 *   - gap before detection: raw == redacted, both advance together
 *   - at placeholder: redacted advances by placeholderLen, raw advances by (end-start)
 */
function computeConsistentCut(
  redactedCut: number,
  accepted: Detection[],
): { redactedCut: number; rawCut: number } {
  let rawPos = 0
  let redactedPos = 0

  for (const d of accepted) {
    const placeholderLen = `[REDACTED_${d.entity_type}]`.length

    // Advance through the gap before this detection (raw == redacted here)
    const gapRaw = d.start - rawPos
    if (redactedPos + gapRaw >= redactedCut) {
      // The cut falls within this gap — clean boundary, no clamping needed.
      const offset = redactedCut - redactedPos
      return { redactedCut, rawCut: rawPos + offset }
    }
    rawPos += gapRaw
    redactedPos += gapRaw

    // Now at the placeholder: redacted span is [redactedPos, redactedPos + placeholderLen).
    if (redactedPos + placeholderLen > redactedCut) {
      // The cut falls STRICTLY INSIDE this placeholder — clamp down to placeholder start
      // so no partial placeholder is ever emitted.
      return { redactedCut: redactedPos, rawCut: rawPos }
    }
    // Cut is at or after the end of this placeholder — consume it and continue.
    rawPos = d.end
    redactedPos += placeholderLen
  }

  // Cut falls after all detections — remainder maps 1:1
  const offset = redactedCut - redactedPos
  return { redactedCut, rawCut: rawPos + offset }
}
