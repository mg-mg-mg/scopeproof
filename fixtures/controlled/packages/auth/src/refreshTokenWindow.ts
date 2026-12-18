/**
 * auth token lifecycle: refreshToken handling.
 *
 * This module is part of the auth package and is unrelated to the
 * policy retry budget. It keeps its own refreshToken state and exposes a small API
 * used by the auth entry point and by its tests.
 */

export interface RefreshTokenWindowOptions {
  refreshToken?: number
  issuer?: string
  enabled?: boolean
}

const DEFAULT_REFRESH_TOKEN = 73

export function createRefreshTokenWindow(options: RefreshTokenWindowOptions = {}) {
  const state = {
    refreshToken: options.refreshToken ?? DEFAULT_REFRESH_TOKEN,
    issuer: options.issuer ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** refresh one unit of refreshToken work. */
    refresh(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.refreshToken
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current refreshToken state without changing it. */
    snapshot(): { refreshToken: number; issuer: string; seen: number } {
      return { refreshToken: state.refreshToken, issuer: state.issuer, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeRefreshTokenWindow(options: RefreshTokenWindowOptions = {}): string {
  return `auth.refreshToken enabled=${options.enabled ?? true} limit=${options.refreshToken ?? DEFAULT_REFRESH_TOKEN}`
}
