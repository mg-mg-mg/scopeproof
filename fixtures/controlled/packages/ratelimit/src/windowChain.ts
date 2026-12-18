/**
 * ratelimit request throttling: window handling.
 *
 * This module is part of the ratelimit package and is unrelated to the
 * policy retry budget. It keeps its own window state and exposes a small API
 * used by the ratelimit entry point and by its tests.
 */

export interface WindowChainOptions {
  window?: number
  burst?: string
  enabled?: boolean
}

const DEFAULT_WINDOW = 66

export function createWindowChain(options: WindowChainOptions = {}) {
  const state = {
    window: options.window ?? DEFAULT_WINDOW,
    burst: options.burst ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** consume one unit of window work. */
    consume(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.window
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current window state without changing it. */
    snapshot(): { window: number; burst: string; seen: number } {
      return { window: state.window, burst: state.burst, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeWindowChain(options: WindowChainOptions = {}): string {
  return `ratelimit.window enabled=${options.enabled ?? true} limit=${options.window ?? DEFAULT_WINDOW}`
}
