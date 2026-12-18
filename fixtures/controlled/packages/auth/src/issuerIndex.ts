/**
 * auth token lifecycle: issuer handling.
 *
 * This module is part of the auth package and is unrelated to the
 * policy retry budget. It keeps its own issuer state and exposes a small API
 * used by the auth entry point and by its tests.
 */

export interface IssuerIndexOptions {
  issuer?: number
  claim?: string
  enabled?: boolean
}

const DEFAULT_ISSUER = 38

export function createIssuerIndex(options: IssuerIndexOptions = {}) {
  const state = {
    issuer: options.issuer ?? DEFAULT_ISSUER,
    claim: options.claim ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** refresh one unit of issuer work. */
    refresh(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.issuer
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current issuer state without changing it. */
    snapshot(): { issuer: number; claim: string; seen: number } {
      return { issuer: state.issuer, claim: state.claim, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeIssuerIndex(options: IssuerIndexOptions = {}): string {
  return `auth.issuer enabled=${options.enabled ?? true} limit=${options.issuer ?? DEFAULT_ISSUER}`
}
