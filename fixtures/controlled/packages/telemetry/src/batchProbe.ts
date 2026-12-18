/**
 * telemetry metrics and tracing: batch handling.
 *
 * This module is part of the telemetry package and is unrelated to the
 * policy retry budget. It keeps its own batch state and exposes a small API
 * used by the telemetry entry point and by its tests.
 */

export interface BatchProbeOptions {
  batch?: number
  histogram?: string
  enabled?: boolean
}

const DEFAULT_BATCH = 52

export function createBatchProbe(options: BatchProbeOptions = {}) {
  const state = {
    batch: options.batch ?? DEFAULT_BATCH,
    histogram: options.histogram ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** record one unit of batch work. */
    record(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.batch
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current batch state without changing it. */
    snapshot(): { batch: number; histogram: string; seen: number } {
      return { batch: state.batch, histogram: state.histogram, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeBatchProbe(options: BatchProbeOptions = {}): string {
  return `telemetry.batch enabled=${options.enabled ?? true} limit=${options.batch ?? DEFAULT_BATCH}`
}
