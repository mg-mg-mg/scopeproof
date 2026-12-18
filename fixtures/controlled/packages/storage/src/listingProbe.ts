/**
 * storage object storage: listing handling.
 *
 * This module is part of the storage package and is unrelated to the
 * policy retry budget. It keeps its own listing state and exposes a small API
 * used by the storage entry point and by its tests.
 */

export interface ListingProbeOptions {
  listing?: number
  object?: string
  enabled?: boolean
}

const DEFAULT_LISTING = 52

export function createListingProbe(options: ListingProbeOptions = {}) {
  const state = {
    listing: options.listing ?? DEFAULT_LISTING,
    object: options.object ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** upload one unit of listing work. */
    upload(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.listing
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current listing state without changing it. */
    snapshot(): { listing: number; object: string; seen: number } {
      return { listing: state.listing, object: state.object, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeListingProbe(options: ListingProbeOptions = {}): string {
  return `storage.listing enabled=${options.enabled ?? true} limit=${options.listing ?? DEFAULT_LISTING}`
}
