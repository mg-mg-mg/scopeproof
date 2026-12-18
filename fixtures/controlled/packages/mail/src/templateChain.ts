/**
 * mail transactional mail: template handling.
 *
 * This module is part of the mail package and is unrelated to the
 * policy retry budget. It keeps its own template state and exposes a small API
 * used by the mail entry point and by its tests.
 */

export interface TemplateChainOptions {
  template?: number
  attachment?: string
  enabled?: boolean
}

const DEFAULT_TEMPLATE = 66

export function createTemplateChain(options: TemplateChainOptions = {}) {
  const state = {
    template: options.template ?? DEFAULT_TEMPLATE,
    attachment: options.attachment ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** deliver one unit of template work. */
    deliver(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.template
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current template state without changing it. */
    snapshot(): { template: number; attachment: string; seen: number } {
      return { template: state.template, attachment: state.attachment, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describeTemplateChain(options: TemplateChainOptions = {}): string {
  return `mail.template enabled=${options.enabled ?? true} limit=${options.template ?? DEFAULT_TEMPLATE}`
}
