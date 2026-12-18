/**
 * mail transactional mail: subject handling.
 *
 * This module is part of the mail package and is unrelated to the
 * policy retry budget. It keeps its own subject state and exposes a small API
 * used by the mail entry point and by its tests.
 */

export interface SubjectReportOptions {
  subject?: number
  digest?: string
  enabled?: boolean
}

const DEFAULT_SUBJECT = 24

export function createSubjectReport(options: SubjectReportOptions = {}) {
  const state = {
    subject: options.subject ?? DEFAULT_SUBJECT,
    digest: options.digest ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** deliver one unit of subject work. */
    deliver(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.subject
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current subject state without changing it. */
    snapshot(): { subject: number; digest: string; seen: number } {
      return { subject: state.subject, digest: state.digest, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeSubjectReport(options: SubjectReportOptions = {}): string {
  return `mail.subject enabled=${options.enabled ?? true} limit=${options.subject ?? DEFAULT_SUBJECT}`
}
