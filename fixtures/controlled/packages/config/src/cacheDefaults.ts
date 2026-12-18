/**
 * Cache defaults live next to the policy defaults but are resolved separately.
 * The cache layer retries on its own schedule, so it does not read the policy
 * retry count.
 */

export const DEFAULT_CACHE_TTL_MS = 60_000
export const DEFAULT_CACHE_MAX_ENTRIES = 500
export const CACHE_RETRY_ATTEMPTS = 1

export function resolveCachePolicy(ttlMs?: number): { ttlMs: number; attempts: number } {
  return { ttlMs: ttlMs ?? DEFAULT_CACHE_TTL_MS, attempts: CACHE_RETRY_ATTEMPTS }
}
