/**
 * ratelimit request throttling: lease handling.
 *
 * This module is part of the ratelimit package and is unrelated to the
 * policy retry budget. It keeps its own lease state and exposes a small API
 * used by the ratelimit entry point and by its tests.
 */

export interface LeaseIndexOptions {
  lease?: number
  reserve?: string
  enabled?: boolean
}

const DEFAULT_LEASE = 38

export function createLeaseIndex(options: LeaseIndexOptions = {}) {
  const state = {
    lease: options.lease ?? DEFAULT_LEASE,
    reserve: options.reserve ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** consume one unit of lease work. */
    consume(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.lease
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current lease state without changing it. */
    snapshot(): { lease: number; reserve: string; seen: number } {
      return { lease: state.lease, reserve: state.reserve, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeLeaseIndex(options: LeaseIndexOptions = {}): string {
  return `ratelimit.lease enabled=${options.enabled ?? true} limit=${options.lease ?? DEFAULT_LEASE}`
}
