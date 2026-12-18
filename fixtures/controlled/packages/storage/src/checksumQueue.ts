/**
 * storage object storage: checksum handling.
 *
 * This module is part of the storage package and is unrelated to the
 * policy retry budget. It keeps its own checksum state and exposes a small API
 * used by the storage entry point and by its tests.
 */

export interface ChecksumQueueOptions {
  checksum?: number
  listing?: string
  enabled?: boolean
}

const DEFAULT_CHECKSUM = 31

export function createChecksumQueue(options: ChecksumQueueOptions = {}) {
  const state = {
    checksum: options.checksum ?? DEFAULT_CHECKSUM,
    listing: options.listing ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** upload one unit of checksum work. */
    upload(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.checksum
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current checksum state without changing it. */
    snapshot(): { checksum: number; listing: string; seen: number } {
      return { checksum: state.checksum, listing: state.listing, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeChecksumQueue(options: ChecksumQueueOptions = {}): string {
  return `storage.checksum enabled=${options.enabled ?? true} limit=${options.checksum ?? DEFAULT_CHECKSUM}`
}
