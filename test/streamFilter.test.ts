import { describe, it, expect } from 'vitest'
import { StreamFilter } from '../src/guardrails/streamFilter.js'
import { GuardrailEngine } from '../src/guardrails/engine.js'
import type { WardenConfig } from '../src/config/schema.js'

const guardrails: WardenConfig['guardrails'] = {
  pii: { stages: ['stream'], entities: ['EMAIL', 'CREDIT_CARD'], action: 'redact' },
  secrets: { stages: ['stream'], action: 'block' },
  injection: { stages: ['input'], action: 'flag' },
  blocklist: { stages: ['input'], terms: [], action: 'block' },
}

function makeFilter() {
  return new StreamFilter(new GuardrailEngine(guardrails).checksFor('stream'))
}

/** Push chunks through a fresh filter, return concatenated output + final verdicts. */
function run(chunks: string[]) {
  const f = makeFilter()
  let out = ''
  for (const c of chunks) {
    const r = f.push(c)
    if (r.blocked) return { out, blocked: true as const }
    out += r.text
  }
  const fin = f.flush()
  return { out: out + fin.text, blocked: fin.blocked }
}

const MESSAGE = 'Contact kavuma@example.com or card 4111 1111 1111 1111 for details. Thanks!'
const EXPECTED = 'Contact [REDACTED_EMAIL] or card [REDACTED_CREDIT_CARD] for details. Thanks!'

function rechunk(s: string, sizes: number[]): string[] {
  const out: string[] = []
  let i = 0, k = 0
  while (i < s.length) {
    const n = sizes[k % sizes.length]!
    out.push(s.slice(i, i + n))
    i += n
    k++
  }
  return out
}

describe('StreamFilter', () => {
  it('redacts an email split across chunks', () => {
    expect(run(['Contact kav', 'uma@example.com today. Bye']).out)
      .toBe('Contact [REDACTED_EMAIL] today. Bye')
  })

  it('chunk-boundary invariance: every re-chunking yields identical output', () => {
    const single = run([MESSAGE]).out
    expect(single).toBe(EXPECTED)
    for (const sizes of [[1], [2], [3], [5], [7], [11], [64], [1, 9, 3], [13, 2]]) {
      expect(run(rechunk(MESSAGE, sizes)).out).toBe(single)
    }
  })

  it('adversarial splits inside entities are caught', () => {
    // split mid-card-number and mid-email
    expect(run(['card 4111 1111 11', '11 1111 end. ok']).out).toContain('[REDACTED_CREDIT_CARD]')
    expect(run(['a', '@', 'b', '.', 'c', 'o', 'm', ' tail word']).out).toContain('[REDACTED_EMAIL]')
  })

  it('block check mid-stream reports blocked', () => {
    const r = run(['the key is AKIAIOSFODNN7EXAMPLE oops. more text'])
    expect(r.blocked).toBe(true)
  })

  it('caps held text at 256 chars (pathological unbroken input still flows)', () => {
    const f = makeFilter()
    let emitted = ''
    for (let i = 0; i < 10; i++) emitted += f.push('x'.repeat(100)).text
    expect(emitted.length).toBeGreaterThan(0)
  })

  it('flush emits the held tail', () => {
    const f = makeFilter()
    const a = f.push('ends without whitespace:a@b.com')
    const b = f.flush()
    expect(a.text + b.text).toBe('ends without whitespace:[REDACTED_EMAIL]')
  })

  it('overflow path: never emits a truncated placeholder (whitespace-free invariance)', () => {
    // 238 z's + '!!' breaks greedy email match; 'a@b.com' (7 chars) detected at raw [240,247);
    // 55 digit chars as tail (digits can't extend TLD so email ends at 247).
    // redacted = 240 + '[REDACTED_EMAIL]'(16) + 55 = 311 chars; limit = 311-64 = 247, which
    // falls INSIDE the placeholder at redacted [240,256) → single-push truncates '[REDACT…'.
    const msg = 'z'.repeat(238) + '!!' + 'a@b.com' + '1'.repeat(55)
    const single = run([msg]).out
    expect(single).not.toMatch(/\[REDACTED_[A-Z_]*$/)        // no dangling partial at any boundary…
    expect(single).not.toMatch(/\[REDACTED_EMAIL(?!\])/)     // …and specifically not a truncated EMAIL placeholder
    for (const sizes of [[1], [7], [50], [255], [13, 2]]) {
      expect(run(rechunk(msg, sizes)).out).toBe(single)
    }
  })

  it('overflow path with an email inside unbroken text', () => {
    // Similar: 190 x's + '@@' to break greedy match + 'b@c.io' (6 chars) at raw [192,198)
    // + 60 digit chars. redacted = 192 + 16 + 60 = 268; limit = 268-64 = 204, inside [192,208) → BUG.
    const msg = 'x'.repeat(190) + '@@' + 'b@c.io' + '9'.repeat(60)
    const single = run([msg]).out
    expect(single).toContain('[REDACTED_EMAIL]')
    for (const sizes of [[1], [11], [64]]) {
      expect(run(rechunk(msg, sizes)).out).toBe(single)
    }
  })

  it('fuzz: invariance holds across entity offsets, padding styles, and chunkings', () => {
    // Deterministic sweep: entities placed at offsets that straddle the TAIL_HOLD/MAX_HOLD
    // release boundaries, embedded in whitespace-rich and whitespace-free padding,
    // compared across four chunkings. 2 entities × 12 offsets × 2 paddings × 4 chunkings
    // = 192 single-vs-rechunked comparisons.
    //
    // The '!' delimiters in the whitespace-free template keep the entity a *bounded* match:
    // without them the email regex greedily absorbs the entire z-run into one degenerate
    // match wider than the hold window, which is the documented "pathological dense text"
    // limitation (see README Honest scope), not the invariance guarantee under test.
    const entities = ['a@b.com', '4111 1111 1111 1111']
    const offsets = [180, 187, 194, 201, 208, 215, 222, 229, 236, 243, 250, 257]
    const chunkings = [[1], [3], [17], [101]]
    let cases = 0
    for (const entity of entities) {
      for (const offset of offsets) {
        for (const wordy of [true, false]) {
          const pad = wordy ? 'word '.repeat(80) : 'z'.repeat(400)
          const msg = wordy
            ? pad.slice(0, offset) + entity + ' ' + pad.slice(0, 120)
            : pad.slice(0, offset) + '!' + entity + '!' + pad.slice(0, 120)
          const single = run([msg]).out
          for (const sizes of chunkings) {
            expect(run(rechunk(msg, sizes)).out).toBe(single)
            cases++
          }
        }
      }
    }
    expect(cases).toBe(192)
  })
})
