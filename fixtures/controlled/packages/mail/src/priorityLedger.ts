/**
 * mail transactional mail: priority handling.
 *
 * This module is part of the mail package and is unrelated to the
 * policy retry budget. It keeps its own priority state and exposes a small API
 * used by the mail entry point and by its tests.
 */

export interface PriorityLedgerOptions {
  priority?: number
  subject?: string
  enabled?: boolean
}

const DEFAULT_PRIORITY = 59

export function createPriorityLedger(options: PriorityLedgerOptions = {}) {
  const state = {
    priority: options.priority ?? DEFAULT_PRIORITY,
    subject: options.subject ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** deliver one unit of priority work. */
    deliver(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.priority
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current priority state without changing it. */
    snapshot(): { priority: number; subject: string; seen: number } {
      return { priority: state.priority, subject: state.subject, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describePriorityLedger(options: PriorityLedgerOptions = {}): string {
  return `mail.priority enabled=${options.enabled ?? true} limit=${options.priority ?? DEFAULT_PRIORITY}`
}
