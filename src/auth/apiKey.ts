import { createHash, timingSafeEqual } from 'node:crypto'

export function hashKey(key: string): string {
  return `sha256:${createHash('sha256').update(key).digest('hex')}`
}

/**
 * Constant-time lookup: hash the presented key once, then timingSafeEqual
 * against every configured hash (no early exit on match).
 */
export function findVirtualKey<T extends { key_hash: string }>(
  presented: string,
  keys: readonly T[],
): T | undefined {
  const presentedDigest = Buffer.from(hashKey(presented).slice('sha256:'.length), 'hex')
  let found: T | undefined
  for (const k of keys) {
    const digest = Buffer.from(k.key_hash.slice('sha256:'.length), 'hex')
    if (digest.length === presentedDigest.length && timingSafeEqual(digest, presentedDigest)) {
      found ??= k
    }
  }
  return found
}
