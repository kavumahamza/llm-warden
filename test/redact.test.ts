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

  it('handles multiple disjoint spans', () => {
    const text = 'a@b.com and 4111111111111111'
    const out = applyRedactions(text, [
      { detector: 'pii.email', entity_type: 'EMAIL', start: 0, end: 7, score: 1 },
      { detector: 'pii.credit_card', entity_type: 'CREDIT_CARD', start: 12, end: 28, score: 1 },
    ])
    expect(out).toBe('[REDACTED_EMAIL] and [REDACTED_CREDIT_CARD]')
  })

  it('an enclosing span beats a span nested inside it', () => {
    const text = 'pay 4111 1111 1111 1111 now'
    const out = applyRedactions(text, [
      { detector: 'pii.credit_card', entity_type: 'CREDIT_CARD', start: 4, end: 23, score: 0.95 },
      { detector: 'pii.phone', entity_type: 'PHONE', start: 6, end: 18, score: 0.7 },
    ])
    expect(out).toBe('pay [REDACTED_CREDIT_CARD] now')
  })

  it('partially overlapping spans: earliest start wins, later overlap skipped', () => {
    const out = applyRedactions('abcdefghij', [
      { detector: 'a', entity_type: 'X', start: 2, end: 6, score: 1 },
      { detector: 'b', entity_type: 'Y', start: 4, end: 9, score: 1 },
    ])
    expect(out).toBe('ab[REDACTED_X]ghij')
  })
})
