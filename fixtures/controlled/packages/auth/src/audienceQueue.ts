/**
 * auth token lifecycle: audience handling.
 *
 * This module is part of the auth package and is unrelated to the
 * policy retry budget. It keeps its own audience state and exposes a small API
 * used by the auth entry point and by its tests.
 */

export interface AudienceQueueOptions {
  audience?: number
  scope?: string
  enabled?: boolean
}

const DEFAULT_AUDIENCE = 31

export function createAudienceQueue(options: AudienceQueueOptions = {}) {
  const state = {
    audience: options.audience ?? DEFAULT_AUDIENCE,
    scope: options.scope ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** refresh one unit of audience work. */
    refresh(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.audience
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current audience state without changing it. */
    snapshot(): { audience: number; scope: string; seen: number } {
      return { audience: state.audience, scope: state.scope, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeAudienceQueue(options: AudienceQueueOptions = {}): string {
  return `auth.audience enabled=${options.enabled ?? true} limit=${options.audience ?? DEFAULT_AUDIENCE}`
}
