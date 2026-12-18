/**
 * mail transactional mail: digest handling.
 *
 * This module is part of the mail package and is unrelated to the
 * policy retry budget. It keeps its own digest state and exposes a small API
 * used by the mail entry point and by its tests.
 */

export interface DigestCacheOptions {
  digest?: number
  template?: string
  enabled?: boolean
}

const DEFAULT_DIGEST = 45

export function createDigestCache(options: DigestCacheOptions = {}) {
  const state = {
    digest: options.digest ?? DEFAULT_DIGEST,
    template: options.template ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** deliver one unit of digest work. */
    deliver(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.digest
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current digest state without changing it. */
    snapshot(): { digest: number; template: string; seen: number } {
      return { digest: state.digest, template: state.template, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeDigestCache(options: DigestCacheOptions = {}): string {
  return `mail.digest enabled=${options.enabled ?? true} limit=${options.digest ?? DEFAULT_DIGEST}`
}
