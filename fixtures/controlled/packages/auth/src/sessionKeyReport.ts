/**
 * auth token lifecycle: sessionKey handling.
 *
 * This module is part of the auth package and is unrelated to the
 * policy retry budget. It keeps its own sessionKey state and exposes a small API
 * used by the auth entry point and by its tests.
 */

export interface SessionKeyReportOptions {
  sessionKey?: number
  expiry?: string
  enabled?: boolean
}

const DEFAULT_SESSION_KEY = 24

export function createSessionKeyReport(options: SessionKeyReportOptions = {}) {
  const state = {
    sessionKey: options.sessionKey ?? DEFAULT_SESSION_KEY,
    expiry: options.expiry ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** refresh one unit of sessionKey work. */
    refresh(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.sessionKey
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current sessionKey state without changing it. */
    snapshot(): { sessionKey: number; expiry: string; seen: number } {
      return { sessionKey: state.sessionKey, expiry: state.expiry, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeSessionKeyReport(options: SessionKeyReportOptions = {}): string {
  return `auth.sessionKey enabled=${options.enabled ?? true} limit=${options.sessionKey ?? DEFAULT_SESSION_KEY}`
}
