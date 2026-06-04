import { createHmac, timingSafeEqual } from 'node:crypto'

const WINDOW_MS = 300_000

export function sign(secret: string, timestampMs: number, rawBody: string): string {
  return createHmac('sha256', secret).update(`${timestampMs}.${rawBody}`).digest('hex')
}

/** Remembers signatures for the validity window so a captured request can't be replayed. */
export class ReplayCache {
  private seen = new Map<string, number>() // sig -> expiry ms

  has(sig: string, nowMs: number): boolean {
    this.gc(nowMs)
    return this.seen.has(sig)
  }
  add(sig: string, nowMs: number): void {
    this.seen.set(sig, nowMs + WINDOW_MS * 2)
  }
  private gc(nowMs: number): void {
    for (const [sig, expiry] of this.seen) if (expiry < nowMs) this.seen.delete(sig)
  }
}

export type VerifyResult = { ok: true } | { ok: false; reason: 'timestamp_out_of_window' | 'bad_signature' | 'replay' }

export function verify(
  secret: string,
  timestampMs: number,
  rawBody: string,
  signature: string,
  nowMs: number,
  cache: ReplayCache,
): VerifyResult {
  if (Math.abs(nowMs - timestampMs) > WINDOW_MS) return { ok: false, reason: 'timestamp_out_of_window' }
  const expected = Buffer.from(sign(secret, timestampMs, rawBody), 'hex')
  const got = Buffer.from(signature, 'hex')
  if (got.length !== expected.length || !timingSafeEqual(expected, got)) {
    return { ok: false, reason: 'bad_signature' }
  }
  if (cache.has(signature, nowMs)) return { ok: false, reason: 'replay' }
  cache.add(signature, nowMs)
  return { ok: true }
}
