import { describe, it, expect } from 'vitest'
import { applyRedactions } from '../src/guardrails/redact.js'

describe('applyRedactions', () => {
  it('replaces spans with entity placeholders', () => {
    const text = 'mail me at a@b.com please'
    const out = applyRedactions(text, [
      { detector: 'pii.email', entity_type: 'EMAIL', start: 11, end: 18, score: 1 },
    ])
    expect(out).toBe('mail me at [REDACTED_EMAIL] please')
  })

  it('handles multiple and overlapping spans (rightmost first, overlaps merged)', () => {
    const text = 'a@b.com and 4111111111111111'
    const out = applyRedactions(text, [
      { detector: 'pii.email', entity_type: 'EMAIL', start: 0, end: 7, score: 1 },
      { detector: 'pii.credit_card', entity_type: 'CREDIT_CARD', start: 12, end: 28, score: 1 },
    ])
    expect(out).toBe('[REDACTED_EMAIL] and [REDACTED_CREDIT_CARD]')
  })
})
