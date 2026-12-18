/**
 * auth token lifecycle: claim handling.
 *
 * This module is part of the auth package and is unrelated to the
 * policy retry budget. It keeps its own claim state and exposes a small API
 * used by the auth entry point and by its tests.
 */

export interface ClaimLedgerOptions {
  claim?: number
  sessionKey?: string
  enabled?: boolean
}

const DEFAULT_CLAIM = 59

export function createClaimLedger(options: ClaimLedgerOptions = {}) {
  const state = {
    claim: options.claim ?? DEFAULT_CLAIM,
    sessionKey: options.sessionKey ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** refresh one unit of claim work. */
    refresh(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.claim
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current claim state without changing it. */
    snapshot(): { claim: number; sessionKey: string; seen: number } {
      return { claim: state.claim, sessionKey: state.sessionKey, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeClaimLedger(options: ClaimLedgerOptions = {}): string {
  return `auth.claim enabled=${options.enabled ?? true} limit=${options.claim ?? DEFAULT_CLAIM}`
}
