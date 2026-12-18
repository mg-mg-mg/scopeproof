/**
 * auth token lifecycle: expiry handling.
 *
 * This module is part of the auth package and is unrelated to the
 * policy retry budget. It keeps its own expiry state and exposes a small API
 * used by the auth entry point and by its tests.
 */

export interface ExpiryCacheOptions {
  expiry?: number
  accessToken?: string
  enabled?: boolean
}

const DEFAULT_EXPIRY = 45

export function createExpiryCache(options: ExpiryCacheOptions = {}) {
  const state = {
    expiry: options.expiry ?? DEFAULT_EXPIRY,
    accessToken: options.accessToken ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** refresh one unit of expiry work. */
    refresh(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.expiry
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current expiry state without changing it. */
    snapshot(): { expiry: number; accessToken: string; seen: number } {
      return { expiry: state.expiry, accessToken: state.accessToken, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeExpiryCache(options: ExpiryCacheOptions = {}): string {
  return `auth.expiry enabled=${options.enabled ?? true} limit=${options.expiry ?? DEFAULT_EXPIRY}`
}
