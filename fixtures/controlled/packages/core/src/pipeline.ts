import { getPlugin } from '../../plugins/src/registry'
import type { PipelineStage, StageContext } from './types'

/**
 * Run the retry stage of a pipeline.
 *
 * This module deliberately does not import withRetry. The stage is looked up by
 * name in the plugin registry, which keeps the core package independent of the
 * plugin package at compile time. A default retry count change therefore reaches
 * this path without any import of the retry symbol appearing here.
 */
export async function runRetryStage(context: StageContext): Promise<PipelineStage> {
  const plugin = getPlugin('retry')
  if (!plugin) return { id: 'retry', status: 'skipped' }
  return plugin.run(context)
}

export async function runPipeline(stages: string[], context: StageContext): Promise<PipelineStage[]> {
  const results: PipelineStage[] = []
  for (const id of stages) {
    const plugin = getPlugin(id)
    if (!plugin) {
      results.push({ id, status: 'skipped' })
      continue
    }
    results.push(await plugin.run(context))
  }
  return results
}
