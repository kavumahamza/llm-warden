import { describe, it, expect } from 'vitest'
import { take, newBucket } from '../src/ratelimit/tokenBucket.js'

// rpm 60 = 1 token/second refill; burst = capacity
describe('token bucket', () => {
  it('allows up to burst immediately, then denies', () => {
    let b = newBucket(60, 3, 0)
    for (let i = 0; i < 3; i++) {
      const r = take(b, 0, 60, 3)
      expect(r.allowed).toBe(true)
      b = r.bucket
    }
    const denied = take(b, 0, 60, 3)
    expect(denied.allowed).toBe(false)
    expect(denied.retryAfterMs).toBe(1000) // 1 token/sec
  })

  it('refills over time', () => {
    let b = newBucket(60, 1, 0)
    b = take(b, 0, 60, 1).bucket            // drain
    expect(take(b, 500, 60, 1).allowed).toBe(false)
    expect(take(b, 1000, 60, 1).allowed).toBe(true)
  })

  it('never exceeds burst capacity', () => {
    const b = newBucket(60, 2, 0)
    const r = take(b, 60_000, 60, 2)        // a minute later
    expect(r.bucket.tokens).toBeLessThanOrEqual(2)
  })
})
