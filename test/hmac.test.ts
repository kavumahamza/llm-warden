import { describe, it, expect } from 'vitest'
import { sign, verify, ReplayCache } from '../src/auth/hmac.js'

const SECRET = 'shhh'
const BODY = '{"hello":"world"}'

describe('hmac signed requests', () => {
  it('accepts a valid signature inside the window', () => {
    const now = 1_000_000_000_000
    const sig = sign(SECRET, now, BODY)
    const cache = new ReplayCache()
    expect(verify(SECRET, now, BODY, sig, now + 1000, cache).ok).toBe(true)
  })

  it('rejects outside the ±300s window', () => {
    const now = 1_000_000_000_000
    const sig = sign(SECRET, now, BODY)
    const r = verify(SECRET, now, BODY, sig, now + 301_000, new ReplayCache())
    expect(r.ok).toBe(false)
    expect(r).toMatchObject({ ok: false, reason: 'timestamp_out_of_window' })
  })

  it('rejects a tampered body', () => {
    const now = 1_000_000_000_000
    const sig = sign(SECRET, now, BODY)
    expect(verify(SECRET, now, BODY + 'x', sig, now, new ReplayCache()).ok).toBe(false)
  })

  it('rejects a replayed signature', () => {
    const now = 1_000_000_000_000
    const sig = sign(SECRET, now, BODY)
    const cache = new ReplayCache()
    expect(verify(SECRET, now, BODY, sig, now, cache).ok).toBe(true)
    const replay = verify(SECRET, now, BODY, sig, now + 1, cache)
    expect(replay.ok).toBe(false)
    expect(replay).toMatchObject({ ok: false, reason: 'replay' })
  })
})
