/**
 * telemetry metrics and tracing: span handling.
 *
 * This module is part of the telemetry package and is unrelated to the
 * policy retry budget. It keeps its own span state and exposes a small API
 * used by the telemetry entry point and by its tests.
 */

export interface SpanReportOptions {
  span?: number
  label?: string
  enabled?: boolean
}

const DEFAULT_SPAN = 24

export function createSpanReport(options: SpanReportOptions = {}) {
  const state = {
    span: options.span ?? DEFAULT_SPAN,
    label: options.label ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** record one unit of span work. */
    record(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.span
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current span state without changing it. */
    snapshot(): { span: number; label: string; seen: number } {
      return { span: state.span, label: state.label, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeSpanReport(options: SpanReportOptions = {}): string {
  return `telemetry.span enabled=${options.enabled ?? true} limit=${options.span ?? DEFAULT_SPAN}`
}
