/**
 * ratelimit request throttling: quota handling.
 *
 * This module is part of the ratelimit package and is unrelated to the
 * policy retry budget. It keeps its own quota state and exposes a small API
 * used by the ratelimit entry point and by its tests.
 */

export interface QuotaReportOptions {
  quota?: number
  penalty?: string
  enabled?: boolean
}

const DEFAULT_QUOTA = 24

export function createQuotaReport(options: QuotaReportOptions = {}) {
  const state = {
    quota: options.quota ?? DEFAULT_QUOTA,
    penalty: options.penalty ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** consume one unit of quota work. */
    consume(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.quota
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current quota state without changing it. */
    snapshot(): { quota: number; penalty: string; seen: number } {
      return { quota: state.quota, penalty: state.penalty, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeQuotaReport(options: QuotaReportOptions = {}): string {
  return `ratelimit.quota enabled=${options.enabled ?? true} limit=${options.quota ?? DEFAULT_QUOTA}`
}
