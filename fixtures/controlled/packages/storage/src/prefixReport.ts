/**
 * storage object storage: prefix handling.
 *
 * This module is part of the storage package and is unrelated to the
 * policy retry budget. It keeps its own prefix state and exposes a small API
 * used by the storage entry point and by its tests.
 */

export interface PrefixReportOptions {
  prefix?: number
  partSize?: string
  enabled?: boolean
}

const DEFAULT_PREFIX = 24

export function createPrefixReport(options: PrefixReportOptions = {}) {
  const state = {
    prefix: options.prefix ?? DEFAULT_PREFIX,
    partSize: options.partSize ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** upload one unit of prefix work. */
    upload(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.prefix
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current prefix state without changing it. */
    snapshot(): { prefix: number; partSize: string; seen: number } {
      return { prefix: state.prefix, partSize: state.partSize, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describePrefixReport(options: PrefixReportOptions = {}): string {
  return `storage.prefix enabled=${options.enabled ?? true} limit=${options.prefix ?? DEFAULT_PREFIX}`
}
