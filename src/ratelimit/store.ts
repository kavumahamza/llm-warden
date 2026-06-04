import type { Bucket } from './tokenBucket.js'

/** Pluggable rate-limit state. v1 ships in-memory; Redis can implement this later. */
export interface Store {
  get(key: string): Bucket | undefined
  set(key: string, bucket: Bucket): void
}

export class InMemoryStore implements Store {
  private map = new Map<string, Bucket>()
  get(key: string) { return this.map.get(key) }
  set(key: string, bucket: Bucket) { this.map.set(key, bucket) }
}
