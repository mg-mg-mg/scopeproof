import { DEFAULT_RETRY_COUNT } from '../../../config/src/defaults'
import { resolvePolicy } from '../../../config/src/index'
import type { PolicyOverrides } from '../../../config/src/schemas'
import { backoffDelay } from './backoff'

export interface RetryOutcome<T> {
  value: T
  attempts: number
}

/**
 * Run an operation, retrying failed attempts with exponential backoff.
 *
 * The retry count comes from the resolved policy. The explicit fallback below is
 * only reached when a caller hands in a policy object that predates the resolver
 * and therefore carries no retryCount at all.
 */
export async function withRetry<T>(
  operation: () => Promise<T>,
  policy: PolicyOverrides = {},
): Promise<T> {
  const resolved = resolvePolicy(policy)
  const retries = resolved.retryCount ?? DEFAULT_RETRY_COUNT
  let lastError: unknown = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await operation()
    } catch (error) {
      lastError = error
      if (attempt === retries) break
      await backoffDelay(resolved.backoffMs, attempt)
    }
  }
  throw lastError
}

export async function withRetryOutcome<T>(
  operation: () => Promise<T>,
  policy: PolicyOverrides = {},
): Promise<RetryOutcome<T>> {
  let attempts = 0
  const value = await withRetry(async () => {
    attempts++
    return operation()
  }, policy)
  return { value, attempts }
}
