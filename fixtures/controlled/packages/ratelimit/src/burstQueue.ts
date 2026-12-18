/**
 * ratelimit request throttling: burst handling.
 *
 * This module is part of the ratelimit package and is unrelated to the
 * policy retry budget. It keeps its own burst state and exposes a small API
 * used by the ratelimit entry point and by its tests.
 */

export interface BurstQueueOptions {
  burst?: number
  ceiling?: string
  enabled?: boolean
}

const DEFAULT_BURST = 31

export function createBurstQueue(options: BurstQueueOptions = {}) {
  const state = {
    burst: options.burst ?? DEFAULT_BURST,
    ceiling: options.ceiling ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** consume one unit of burst work. */
    consume(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.burst
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current burst state without changing it. */
    snapshot(): { burst: number; ceiling: string; seen: number } {
      return { burst: state.burst, ceiling: state.ceiling, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeBurstQueue(options: BurstQueueOptions = {}): string {
  return `ratelimit.burst enabled=${options.enabled ?? true} limit=${options.burst ?? DEFAULT_BURST}`
}
