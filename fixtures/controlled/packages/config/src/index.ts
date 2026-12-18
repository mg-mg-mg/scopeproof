import { DEFAULT_BACKOFF_MS, DEFAULT_MAX_CONCURRENCY, DEFAULT_RETRY_COUNT, DEFAULT_TIMEOUT_MS } from './defaults'
import type { PolicyOverrides, ResolvedPolicy } from './schemas'

export * from './defaults'
export * from './schemas'
export { DEFAULT_RETRIES } from './aliases'

/**
 * Merge caller overrides over compiled defaults.
 *
 * Callers that pass nothing get the compiled defaults, which is why a change to
 * DEFAULT_RETRY_COUNT reaches services that never mention retries at all.
 */
export function resolvePolicy(overrides: PolicyOverrides = {}): ResolvedPolicy {
  const retryCount = overrides.retryCount ?? DEFAULT_RETRY_COUNT
  const timeoutMs = overrides.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const backoffMs = overrides.backoffMs ?? DEFAULT_BACKOFF_MS
  const maxConcurrency = overrides.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY
  return {
    retryCount,
    timeoutMs,
    backoffMs,
    maxConcurrency,
    source: Object.keys(overrides).length === 0 ? 'default' : 'caller',
  }
}

export function describePolicy(policy: ResolvedPolicy): string {
  return `retries=${policy.retryCount} timeout=${policy.timeoutMs}ms backoff=${policy.backoffMs}ms source=${policy.source}`
}
