/**
 * mail transactional mail: attachment handling.
 *
 * This module is part of the mail package and is unrelated to the
 * policy retry budget. It keeps its own attachment state and exposes a small API
 * used by the mail entry point and by its tests.
 */

export interface AttachmentQueueOptions {
  attachment?: number
  header?: string
  enabled?: boolean
}

const DEFAULT_ATTACHMENT = 31

export function createAttachmentQueue(options: AttachmentQueueOptions = {}) {
  const state = {
    attachment: options.attachment ?? DEFAULT_ATTACHMENT,
    header: options.header ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** deliver one unit of attachment work. */
    deliver(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.attachment
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current attachment state without changing it. */
    snapshot(): { attachment: number; header: string; seen: number } {
      return { attachment: state.attachment, header: state.header, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeAttachmentQueue(options: AttachmentQueueOptions = {}): string {
  return `mail.attachment enabled=${options.enabled ?? true} limit=${options.attachment ?? DEFAULT_ATTACHMENT}`
}
