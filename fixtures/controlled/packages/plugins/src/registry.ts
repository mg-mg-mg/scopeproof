import type { StageContext, PipelineStage } from '../../core/src/types'
import { authPlugin } from './authPlugin'
import { cachePlugin } from './cachePlugin'
import { retryPlugin } from './retryPlugin'

export interface Plugin {
  id: string
  run(context: StageContext): Promise<PipelineStage>
}

const plugins = new Map<string, Plugin>()

export function registerPlugin(plugin: Plugin): void {
  plugins.set(plugin.id, plugin)
}

export function getPlugin(id: string): Plugin | undefined {
  return plugins.get(id)
}

export function listPlugins(): string[] {
  return [...plugins.keys()].sort()
}

registerPlugin(authPlugin)
registerPlugin(cachePlugin)
registerPlugin(retryPlugin)
