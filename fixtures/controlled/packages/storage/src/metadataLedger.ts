/**
 * storage object storage: metadata handling.
 *
 * This module is part of the storage package and is unrelated to the
 * policy retry budget. It keeps its own metadata state and exposes a small API
 * used by the storage entry point and by its tests.
 */

export interface MetadataLedgerOptions {
  metadata?: number
  prefix?: string
  enabled?: boolean
}

const DEFAULT_METADATA = 59

export function createMetadataLedger(options: MetadataLedgerOptions = {}) {
  const state = {
    metadata: options.metadata ?? DEFAULT_METADATA,
    prefix: options.prefix ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** upload one unit of metadata work. */
    upload(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.metadata
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current metadata state without changing it. */
    snapshot(): { metadata: number; prefix: string; seen: number } {
      return { metadata: state.metadata, prefix: state.prefix, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeMetadataLedger(options: MetadataLedgerOptions = {}): string {
  return `storage.metadata enabled=${options.enabled ?? true} limit=${options.metadata ?? DEFAULT_METADATA}`
}
