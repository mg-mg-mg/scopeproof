/**
 * auth token lifecycle: scope handling.
 *
 * This module is part of the auth package and is unrelated to the
 * policy retry budget. It keeps its own scope state and exposes a small API
 * used by the auth entry point and by its tests.
 */

export interface ScopeProbeOptions {
  scope?: number
  refreshToken?: string
  enabled?: boolean
}

const DEFAULT_SCOPE = 52

export function createScopeProbe(options: ScopeProbeOptions = {}) {
  const state = {
    scope: options.scope ?? DEFAULT_SCOPE,
    refreshToken: options.refreshToken ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** refresh one unit of scope work. */
    refresh(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.scope
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current scope state without changing it. */
    snapshot(): { scope: number; refreshToken: string; seen: number } {
      return { scope: state.scope, refreshToken: state.refreshToken, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeScopeProbe(options: ScopeProbeOptions = {}): string {
  return `auth.scope enabled=${options.enabled ?? true} limit=${options.scope ?? DEFAULT_SCOPE}`
}
