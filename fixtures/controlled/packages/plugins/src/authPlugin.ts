import type { PipelineStage, StageContext } from '../../core/src/types'
import { refreshToken } from '../../auth/src/tokenRefresh'

export const authPlugin = {
  id: 'auth',
  async run(context: StageContext): Promise<PipelineStage> {
    const token = await refreshToken(context.requestId)
    if (!token) return { id: 'auth', status: 'failed', detail: 'no token' }
    return { id: 'auth', status: 'ok', detail: token.kind }
  },
}
