/**
 * ratelimit request throttling: ceiling handling.
 *
 * This module is part of the ratelimit package and is unrelated to the
 * policy retry budget. It keeps its own ceiling state and exposes a small API
 * used by the ratelimit entry point and by its tests.
 */

export interface CeilingProbeOptions {
  ceiling?: number
  bucket?: string
  enabled?: boolean
}

const DEFAULT_CEILING = 52

export function createCeilingProbe(options: CeilingProbeOptions = {}) {
  const state = {
    ceiling: options.ceiling ?? DEFAULT_CEILING,
    bucket: options.bucket ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** consume one unit of ceiling work. */
    consume(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.ceiling
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current ceiling state without changing it. */
    snapshot(): { ceiling: number; bucket: string; seen: number } {
      return { ceiling: state.ceiling, bucket: state.bucket, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeCeilingProbe(options: CeilingProbeOptions = {}): string {
  return `ratelimit.ceiling enabled=${options.enabled ?? true} limit=${options.ceiling ?? DEFAULT_CEILING}`
}
