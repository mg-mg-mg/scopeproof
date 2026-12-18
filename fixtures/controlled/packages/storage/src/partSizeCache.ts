/**
 * storage object storage: partSize handling.
 *
 * This module is part of the storage package and is unrelated to the
 * policy retry budget. It keeps its own partSize state and exposes a small API
 * used by the storage entry point and by its tests.
 */

export interface PartSizeCacheOptions {
  partSize?: number
  bucket?: string
  enabled?: boolean
}

const DEFAULT_PART_SIZE = 45

export function createPartSizeCache(options: PartSizeCacheOptions = {}) {
  const state = {
    partSize: options.partSize ?? DEFAULT_PART_SIZE,
    bucket: options.bucket ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** upload one unit of partSize work. */
    upload(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.partSize
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current partSize state without changing it. */
    snapshot(): { partSize: number; bucket: string; seen: number } {
      return { partSize: state.partSize, bucket: state.bucket, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describePartSizeCache(options: PartSizeCacheOptions = {}): string {
  return `storage.partSize enabled=${options.enabled ?? true} limit=${options.partSize ?? DEFAULT_PART_SIZE}`
}
