import { resolvePolicy } from '../../config/src/index'
import { withRetry } from '../../core/src/retry/withRetry'

export interface Job {
  id: string
  kind: 'email' | 'invoice' | 'export'
  payload: Record<string, unknown>
}

export async function processJob(job: Job): Promise<{ id: string; ok: boolean }> {
  const policy = resolvePolicy()
  try {
    await withRetry(async () => {
      const response = await fetch('https://jobs.internal/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(job),
      })
      if (!response.ok) throw new Error(`job failed: ${response.status}`)
    }, policy)
    return { id: job.id, ok: true }
  } catch {
    return { id: job.id, ok: false }
  }
}

export function describeWorker(): string {
  const resolved = resolvePolicy()
  return `queue worker: retries=${resolved.retryCount}`
}
