/**
 * telemetry metrics and tracing: exporter handling.
 *
 * This module is part of the telemetry package and is unrelated to the
 * policy retry budget. It keeps its own exporter state and exposes a small API
 * used by the telemetry entry point and by its tests.
 */

export interface ExporterQueueOptions {
  exporter?: number
  batch?: string
  enabled?: boolean
}

const DEFAULT_EXPORTER = 31

export function createExporterQueue(options: ExporterQueueOptions = {}) {
  const state = {
    exporter: options.exporter ?? DEFAULT_EXPORTER,
    batch: options.batch ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** record one unit of exporter work. */
    record(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.exporter
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current exporter state without changing it. */
    snapshot(): { exporter: number; batch: string; seen: number } {
      return { exporter: state.exporter, batch: state.batch, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeExporterQueue(options: ExporterQueueOptions = {}): string {
  return `telemetry.exporter enabled=${options.enabled ?? true} limit=${options.exporter ?? DEFAULT_EXPORTER}`
}
