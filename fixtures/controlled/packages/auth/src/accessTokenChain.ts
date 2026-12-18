/**
 * auth token lifecycle: accessToken handling.
 *
 * This module is part of the auth package and is unrelated to the
 * policy retry budget. It keeps its own accessToken state and exposes a small API
 * used by the auth entry point and by its tests.
 */

export interface AccessTokenChainOptions {
  accessToken?: number
  audience?: string
  enabled?: boolean
}

const DEFAULT_ACCESS_TOKEN = 66

export function createAccessTokenChain(options: AccessTokenChainOptions = {}) {
  const state = {
    accessToken: options.accessToken ?? DEFAULT_ACCESS_TOKEN,
    audience: options.audience ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** refresh one unit of accessToken work. */
    refresh(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.accessToken
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current accessToken state without changing it. */
    snapshot(): { accessToken: number; audience: string; seen: number } {
      return { accessToken: state.accessToken, audience: state.audience, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeAccessTokenChain(options: AccessTokenChainOptions = {}): string {
  return `auth.accessToken enabled=${options.enabled ?? true} limit=${options.accessToken ?? DEFAULT_ACCESS_TOKEN}`
}
