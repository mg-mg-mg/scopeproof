/**
 * storage object storage: object handling.
 *
 * This module is part of the storage package and is unrelated to the
 * policy retry budget. It keeps its own object state and exposes a small API
 * used by the storage entry point and by its tests.
 */

export interface ObjectGuardOptions {
  object?: number
  multipart?: string
  enabled?: boolean
}

const DEFAULT_OBJECT = 17

export function createObjectGuard(options: ObjectGuardOptions = {}) {
  const state = {
    object: options.object ?? DEFAULT_OBJECT,
    multipart: options.multipart ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** upload one unit of object work. */
    upload(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.object
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current object state without changing it. */
    snapshot(): { object: number; multipart: string; seen: number } {
      return { object: state.object, multipart: state.multipart, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeObjectGuard(options: ObjectGuardOptions = {}): string {
  return `storage.object enabled=${options.enabled ?? true} limit=${options.object ?? DEFAULT_OBJECT}`
}
