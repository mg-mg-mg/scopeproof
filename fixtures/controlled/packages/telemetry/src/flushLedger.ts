/**
 * telemetry metrics and tracing: flush handling.
 *
 * This module is part of the telemetry package and is unrelated to the
 * policy retry budget. It keeps its own flush state and exposes a small API
 * used by the telemetry entry point and by its tests.
 */

export interface FlushLedgerOptions {
  flush?: number
  span?: string
  enabled?: boolean
}

const DEFAULT_FLUSH = 59

export function createFlushLedger(options: FlushLedgerOptions = {}) {
  const state = {
    flush: options.flush ?? DEFAULT_FLUSH,
    span: options.span ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** record one unit of flush work. */
    record(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.flush
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current flush state without changing it. */
    snapshot(): { flush: number; span: string; seen: number } {
      return { flush: state.flush, span: state.span, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeFlushLedger(options: FlushLedgerOptions = {}): string {
  return `telemetry.flush enabled=${options.enabled ?? true} limit=${options.flush ?? DEFAULT_FLUSH}`
}
