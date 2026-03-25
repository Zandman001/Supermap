/**
 * Simple sliding-window rate limiter.
 * Tracks request timestamps within a 1-minute window.
 */
export class RateLimiter {
  private timestamps: number[] = []
  private maxPerMinute: number

  constructor(maxPerMinute: number) {
    this.maxPerMinute = maxPerMinute
  }

  /** Check if a request can proceed without exceeding the rate limit */
  canProceed(): boolean {
    this.prune()
    return this.timestamps.length < this.maxPerMinute
  }

  /** Record a request timestamp */
  record(): void {
    this.timestamps.push(Date.now())
  }

  /** Remove timestamps older than 1 minute */
  private prune(): void {
    const cutoff = Date.now() - 60_000
    this.timestamps = this.timestamps.filter(t => t > cutoff)
  }

  /** Get remaining requests in current window */
  remaining(): number {
    this.prune()
    return Math.max(0, this.maxPerMinute - this.timestamps.length)
  }
}
