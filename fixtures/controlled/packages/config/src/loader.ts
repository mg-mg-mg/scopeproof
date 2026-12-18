import { DEFAULT_RETRY_COUNT, DEFAULT_TIMEOUT_MS } from './defaults'
import type { PolicyOverrides } from './schemas'

/**
 * Read a policy override from environment variables.
 *
 * Only used by the CLI. Services configure policy in code, so this loader is not
 * part of the service path and does not change the resolved defaults.
 */
export function fromEnvironment(env: Record<string, string | undefined> = process.env): PolicyOverrides {
  const overrides: PolicyOverrides = {}
  const retries = Number.parseInt(env['SCOPEPROOF_RETRIES'] ?? '', 10)
  if (Number.isInteger(retries) && retries >= 0) overrides.retryCount = retries
  const timeout = Number.parseInt(env['SCOPEPROOF_TIMEOUT_MS'] ?? '', 10)
  if (Number.isInteger(timeout) && timeout > 0) overrides.timeoutMs = timeout
  return overrides
}

export function environmentHint(): string {
  return `SCOPEPROOF_RETRIES defaults to ${DEFAULT_RETRY_COUNT}, SCOPEPROOF_TIMEOUT_MS to ${DEFAULT_TIMEOUT_MS}`
}
