/**
 * telemetry metrics and tracing: counter handling.
 *
 * This module is part of the telemetry package and is unrelated to the
 * policy retry budget. It keeps its own counter state and exposes a small API
 * used by the telemetry entry point and by its tests.
 */

export interface CounterChainOptions {
  counter?: number
  exporter?: string
  enabled?: boolean
}

const DEFAULT_COUNTER = 66

export function createCounterChain(options: CounterChainOptions = {}) {
  const state = {
    counter: options.counter ?? DEFAULT_COUNTER,
    exporter: options.exporter ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** record one unit of counter work. */
    record(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.counter
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current counter state without changing it. */
    snapshot(): { counter: number; exporter: string; seen: number } {
      return { counter: state.counter, exporter: state.exporter, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeCounterChain(options: CounterChainOptions = {}): string {
  return `telemetry.counter enabled=${options.enabled ?? true} limit=${options.counter ?? DEFAULT_COUNTER}`
}
