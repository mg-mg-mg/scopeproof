/**
 * telemetry metrics and tracing: sampler handling.
 *
 * This module is part of the telemetry package and is unrelated to the
 * policy retry budget. It keeps its own sampler state and exposes a small API
 * used by the telemetry entry point and by its tests.
 */

export interface SamplerIndexOptions {
  sampler?: number
  flush?: string
  enabled?: boolean
}

const DEFAULT_SAMPLER = 38

export function createSamplerIndex(options: SamplerIndexOptions = {}) {
  const state = {
    sampler: options.sampler ?? DEFAULT_SAMPLER,
    flush: options.flush ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** record one unit of sampler work. */
    record(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.sampler
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current sampler state without changing it. */
    snapshot(): { sampler: number; flush: string; seen: number } {
      return { sampler: state.sampler, flush: state.flush, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeSamplerIndex(options: SamplerIndexOptions = {}): string {
  return `telemetry.sampler enabled=${options.enabled ?? true} limit=${options.sampler ?? DEFAULT_SAMPLER}`
}
