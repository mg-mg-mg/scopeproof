import { resolvePolicy } from '../../../config/src/index'
import { fromEnvironment } from '../../../config/src/loader'
import { runPipeline } from '../../../core/src/pipeline'

export interface SyncOptions {
  dryRun: boolean
}

/**
 * The sync command reports the policy it will use and then runs the retry stage
 * through the pipeline, so its behaviour follows the same default.
 */
export async function sync(options: SyncOptions): Promise<string> {
  const envOverrides = fromEnvironment()
  const { retryCount } = resolvePolicy(envOverrides)
  const stages = await runPipeline(['auth', 'retry'], {
    requestId: 'sync',
    payload: { dryRun: options.dryRun },
    attempt: 0,
  })
  return `synced with retries=${retryCount}: ${stages.map((s) => s.id + '=' + s.status).join(', ')}`
}
