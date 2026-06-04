export interface Bucket {
  tokens: number
  lastRefillMs: number
}

export interface TakeResult {
  allowed: boolean
  retryAfterMs: number
  bucket: Bucket
}

export function newBucket(_rpm: number, burst: number, nowMs: number): Bucket {
  return { tokens: burst, lastRefillMs: nowMs }
}

/** Pure token-bucket step: refill by elapsed time, then try to take one token. */
export function take(bucket: Bucket, nowMs: number, rpm: number, burst: number): TakeResult {
  const ratePerMs = rpm / 60_000
  const refilled = Math.min(burst, bucket.tokens + (nowMs - bucket.lastRefillMs) * ratePerMs)
  if (refilled >= 1) {
    return {
      allowed: true,
      retryAfterMs: 0,
      bucket: { tokens: refilled - 1, lastRefillMs: nowMs },
    }
  }
  return {
    allowed: false,
    retryAfterMs: Math.ceil((1 - refilled) / ratePerMs),
    bucket: { tokens: refilled, lastRefillMs: nowMs },
  }
}
