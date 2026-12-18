import type { PipelineStage, StageContext } from '../../core/src/types'
import { DEFAULT_RETRIES } from '../../config/src/aliases'
import { resolvePolicy } from '../../config/src/index'

export interface RetryPluginConfig {
  retries?: number
  backoffMs?: number
}

function resolvePluginPolicy(config: RetryPluginConfig = {}) {
  const base = resolvePolicy()
  return { ...base, retryCount: config.retries ?? base.retryCount }
}

export const retryPlugin = {
  id: 'retry',
  async run(context: StageContext): Promise<PipelineStage> {
    const policy = resolvePluginPolicy()
    const retries = policy.retryCount ?? DEFAULT_RETRIES
    if (retries <= 0) {
      return { id: 'retry', status: 'skipped', detail: 'no retries configured' }
    }
    return { id: 'retry', status: 'ok', detail: `budget ${retries} for ${context.requestId}` }
  },
}
