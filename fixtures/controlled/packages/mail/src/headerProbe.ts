/**
 * mail transactional mail: header handling.
 *
 * This module is part of the mail package and is unrelated to the
 * policy retry budget. It keeps its own header state and exposes a small API
 * used by the mail entry point and by its tests.
 */

export interface HeaderProbeOptions {
  header?: number
  recipient?: string
  enabled?: boolean
}

const DEFAULT_HEADER = 52

export function createHeaderProbe(options: HeaderProbeOptions = {}) {
  const state = {
    header: options.header ?? DEFAULT_HEADER,
    recipient: options.recipient ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** deliver one unit of header work. */
    deliver(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.header
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current header state without changing it. */
    snapshot(): { header: number; recipient: string; seen: number } {
      return { header: state.header, recipient: state.recipient, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeHeaderProbe(options: HeaderProbeOptions = {}): string {
  return `mail.header enabled=${options.enabled ?? true} limit=${options.header ?? DEFAULT_HEADER}`
}
