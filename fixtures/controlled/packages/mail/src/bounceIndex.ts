/**
 * mail transactional mail: bounce handling.
 *
 * This module is part of the mail package and is unrelated to the
 * policy retry budget. It keeps its own bounce state and exposes a small API
 * used by the mail entry point and by its tests.
 */

export interface BounceIndexOptions {
  bounce?: number
  priority?: string
  enabled?: boolean
}

const DEFAULT_BOUNCE = 38

export function createBounceIndex(options: BounceIndexOptions = {}) {
  const state = {
    bounce: options.bounce ?? DEFAULT_BOUNCE,
    priority: options.priority ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** deliver one unit of bounce work. */
    deliver(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.bounce
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current bounce state without changing it. */
    snapshot(): { bounce: number; priority: string; seen: number } {
      return { bounce: state.bounce, priority: state.priority, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeBounceIndex(options: BounceIndexOptions = {}): string {
  return `mail.bounce enabled=${options.enabled ?? true} limit=${options.bounce ?? DEFAULT_BOUNCE}`
}
