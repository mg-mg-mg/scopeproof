import { resolveCachePolicy } from '../../config/src/cacheDefaults'
import type { PipelineStage, StageContext } from '../../core/src/types'

const store = new Map<string, { value: unknown; expiresAt: number }>()

export const cachePlugin = {
  id: 'cache',
  async run(context: StageContext): Promise<PipelineStage> {
    const { ttlMs } = resolveCachePolicy()
    const key = context.requestId
    const cached = store.get(key)
    if (cached && cached.expiresAt > Date.now()) {
      return { id: 'cache', status: 'ok', detail: 'hit' }
    }
    store.set(key, { value: context.payload, expiresAt: Date.now() + ttlMs })
    return { id: 'cache', status: 'ok', detail: 'miss' }
  },
}

export function clearCache(): void {
  store.clear()
}
