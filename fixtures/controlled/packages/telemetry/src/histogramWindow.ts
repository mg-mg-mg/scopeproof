/**
 * telemetry metrics and tracing: histogram handling.
 *
 * This module is part of the telemetry package and is unrelated to the
 * policy retry budget. It keeps its own histogram state and exposes a small API
 * used by the telemetry entry point and by its tests.
 */

export interface HistogramWindowOptions {
  histogram?: number
  sampler?: string
  enabled?: boolean
}

const DEFAULT_HISTOGRAM = 73

export function createHistogramWindow(options: HistogramWindowOptions = {}) {
  const state = {
    histogram: options.histogram ?? DEFAULT_HISTOGRAM,
    sampler: options.sampler ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** record one unit of histogram work. */
    record(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.histogram
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current histogram state without changing it. */
    snapshot(): { histogram: number; sampler: string; seen: number } {
      return { histogram: state.histogram, sampler: state.sampler, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeHistogramWindow(options: HistogramWindowOptions = {}): string {
  return `telemetry.histogram enabled=${options.enabled ?? true} limit=${options.histogram ?? DEFAULT_HISTOGRAM}`
}
