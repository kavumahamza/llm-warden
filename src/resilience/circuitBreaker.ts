export type BreakerState = 'closed' | 'open' | 'half-open'

export interface BreakerOptions {
  failureThreshold: number
  cooldownMs: number
}

export class CircuitBreaker {
  state: BreakerState = 'closed'
  private failures = 0
  private openedAtMs = 0

  constructor(private opts: BreakerOptions) {}

  /** Once half-open, the single probe was granted by the open→half-open transition;
   *  further calls return false until the probe resolves. */
  canRequest(nowMs: number): boolean {
    if (this.state === 'closed') return true
    if (this.state === 'open' && nowMs - this.openedAtMs >= this.opts.cooldownMs) {
      this.state = 'half-open'
      return true
    }
    return false
  }

  recordSuccess(): void {
    this.failures = 0
    this.state = 'closed'
  }

  recordFailure(nowMs: number): void {
    if (this.state === 'half-open') {
      this.state = 'open'
      this.openedAtMs = nowMs
      return
    }
    this.failures++
    if (this.failures >= this.opts.failureThreshold) {
      this.state = 'open'
      this.openedAtMs = nowMs
    }
  }
}
