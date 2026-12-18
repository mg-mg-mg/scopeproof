/**
 * telemetry metrics and tracing: label handling.
 *
 * This module is part of the telemetry package and is unrelated to the
 * policy retry budget. It keeps its own label state and exposes a small API
 * used by the telemetry entry point and by its tests.
 */

export interface LabelCacheOptions {
  label?: number
  counter?: string
  enabled?: boolean
}

const DEFAULT_LABEL = 45

export function createLabelCache(options: LabelCacheOptions = {}) {
  const state = {
    label: options.label ?? DEFAULT_LABEL,
    counter: options.counter ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** record one unit of label work. */
    record(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.label
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current label state without changing it. */
    snapshot(): { label: number; counter: string; seen: number } {
      return { label: state.label, counter: state.counter, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeLabelCache(options: LabelCacheOptions = {}): string {
  return `telemetry.label enabled=${options.enabled ?? true} limit=${options.label ?? DEFAULT_LABEL}`
}
