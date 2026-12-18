/** Shape of a caller-supplied policy override. Every field is optional. */
export interface PolicyOverrides {
  retryCount?: number
  timeoutMs?: number
  backoffMs?: number
  maxConcurrency?: number
}

/** Shape returned by resolvePolicy: overrides merged over compiled defaults. */
export interface ResolvedPolicy {
  retryCount: number
  timeoutMs: number
  backoffMs: number
  maxConcurrency: number
  source: 'caller' | 'environment' | 'default'
}

export const POLICY_KEYS = ['retryCount', 'timeoutMs', 'backoffMs', 'maxConcurrency'] as const
export type PolicyKey = (typeof POLICY_KEYS)[number]
