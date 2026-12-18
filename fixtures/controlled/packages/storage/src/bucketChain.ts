/**
 * storage object storage: bucket handling.
 *
 * This module is part of the storage package and is unrelated to the
 * policy retry budget. It keeps its own bucket state and exposes a small API
 * used by the storage entry point and by its tests.
 */

export interface BucketChainOptions {
  bucket?: number
  checksum?: string
  enabled?: boolean
}

const DEFAULT_BUCKET = 66

export function createBucketChain(options: BucketChainOptions = {}) {
  const state = {
    bucket: options.bucket ?? DEFAULT_BUCKET,
    checksum: options.checksum ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** upload one unit of bucket work. */
    upload(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.bucket
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current bucket state without changing it. */
    snapshot(): { bucket: number; checksum: string; seen: number } {
      return { bucket: state.bucket, checksum: state.checksum, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeBucketChain(options: BucketChainOptions = {}): string {
  return `storage.bucket enabled=${options.enabled ?? true} limit=${options.bucket ?? DEFAULT_BUCKET}`
}
