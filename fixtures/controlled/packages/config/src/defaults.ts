/**
 * Compiled policy defaults.
 *
 * These values are the last resort of the policy layer: no build step rewrites
 * them, so changing one changes the behaviour of every caller that did not pass
 * an explicit value of its own.
 */

export const DEFAULT_RETRY_COUNT = 3
export const DEFAULT_TIMEOUT_MS = 5_000
export const DEFAULT_BACKOFF_MS = 250
export const DEFAULT_MAX_CONCURRENCY = 8
