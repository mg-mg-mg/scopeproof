/**
 * mail transactional mail: recipient handling.
 *
 * This module is part of the mail package and is unrelated to the
 * policy retry budget. It keeps its own recipient state and exposes a small API
 * used by the mail entry point and by its tests.
 */

export interface RecipientGuardOptions {
  recipient?: number
  bounce?: string
  enabled?: boolean
}

const DEFAULT_RECIPIENT = 17

export function createRecipientGuard(options: RecipientGuardOptions = {}) {
  const state = {
    recipient: options.recipient ?? DEFAULT_RECIPIENT,
    bounce: options.bounce ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** deliver one unit of recipient work. */
    deliver(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.recipient
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current recipient state without changing it. */
    snapshot(): { recipient: number; bounce: string; seen: number } {
      return { recipient: state.recipient, bounce: state.bounce, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeRecipientGuard(options: RecipientGuardOptions = {}): string {
  return `mail.recipient enabled=${options.enabled ?? true} limit=${options.recipient ?? DEFAULT_RECIPIENT}`
}
