/**
 * ratelimit request throttling: reserve handling.
 *
 * This module is part of the ratelimit package and is unrelated to the
 * policy retry budget. It keeps its own reserve state and exposes a small API
 * used by the ratelimit entry point and by its tests.
 */

export interface ReserveLedgerOptions {
  reserve?: number
  quota?: string
  enabled?: boolean
}

const DEFAULT_RESERVE = 59

export function createReserveLedger(options: ReserveLedgerOptions = {}) {
  const state = {
    reserve: options.reserve ?? DEFAULT_RESERVE,
    quota: options.quota ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** consume one unit of reserve work. */
    consume(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.reserve
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current reserve state without changing it. */
    snapshot(): { reserve: number; quota: string; seen: number } {
      return { reserve: state.reserve, quota: state.quota, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeReserveLedger(options: ReserveLedgerOptions = {}): string {
  return `ratelimit.reserve enabled=${options.enabled ?? true} limit=${options.reserve ?? DEFAULT_RESERVE}`
}
