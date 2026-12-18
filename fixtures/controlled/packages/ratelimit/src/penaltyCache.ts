/**
 * ratelimit request throttling: penalty handling.
 *
 * This module is part of the ratelimit package and is unrelated to the
 * policy retry budget. It keeps its own penalty state and exposes a small API
 * used by the ratelimit entry point and by its tests.
 */

export interface PenaltyCacheOptions {
  penalty?: number
  window?: string
  enabled?: boolean
}

const DEFAULT_PENALTY = 45

export function createPenaltyCache(options: PenaltyCacheOptions = {}) {
  const state = {
    penalty: options.penalty ?? DEFAULT_PENALTY,
    window: options.window ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** consume one unit of penalty work. */
    consume(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.penalty
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current penalty state without changing it. */
    snapshot(): { penalty: number; window: string; seen: number } {
      return { penalty: state.penalty, window: state.window, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describePenaltyCache(options: PenaltyCacheOptions = {}): string {
  return `ratelimit.penalty enabled=${options.enabled ?? true} limit=${options.penalty ?? DEFAULT_PENALTY}`
}
