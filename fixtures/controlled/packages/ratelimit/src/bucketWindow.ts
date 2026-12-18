/**
 * ratelimit request throttling: bucket handling.
 *
 * This module is part of the ratelimit package and is unrelated to the
 * policy retry budget. It keeps its own bucket state and exposes a small API
 * used by the ratelimit entry point and by its tests.
 */

export interface BucketWindowOptions {
  bucket?: number
  lease?: string
  enabled?: boolean
}

const DEFAULT_BUCKET = 73

export function createBucketWindow(options: BucketWindowOptions = {}) {
  const state = {
    bucket: options.bucket ?? DEFAULT_BUCKET,
    lease: options.lease ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** consume one unit of bucket work. */
    consume(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.bucket
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current bucket state without changing it. */
    snapshot(): { bucket: number; lease: string; seen: number } {
      return { bucket: state.bucket, lease: state.lease, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeBucketWindow(options: BucketWindowOptions = {}): string {
  return `ratelimit.bucket enabled=${options.enabled ?? true} limit=${options.bucket ?? DEFAULT_BUCKET}`
}
