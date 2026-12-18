/**
 * storage object storage: multipart handling.
 *
 * This module is part of the storage package and is unrelated to the
 * policy retry budget. It keeps its own multipart state and exposes a small API
 * used by the storage entry point and by its tests.
 */

export interface MultipartIndexOptions {
  multipart?: number
  metadata?: string
  enabled?: boolean
}

const DEFAULT_MULTIPART = 38

export function createMultipartIndex(options: MultipartIndexOptions = {}) {
  const state = {
    multipart: options.multipart ?? DEFAULT_MULTIPART,
    metadata: options.metadata ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** upload one unit of multipart work. */
    upload(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.multipart
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current multipart state without changing it. */
    snapshot(): { multipart: number; metadata: string; seen: number } {
      return { multipart: state.multipart, metadata: state.metadata, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeMultipartIndex(options: MultipartIndexOptions = {}): string {
  return `storage.multipart enabled=${options.enabled ?? true} limit=${options.multipart ?? DEFAULT_MULTIPART}`
}
