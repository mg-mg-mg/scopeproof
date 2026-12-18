import { describe, expect, it, mock } from 'bun:test'
import { processJob } from '../src/queueWorker'

describe('queue worker', () => {
  it('gives up after the default retry budget', async () => {
    let calls = 0
    globalThis.fetch = mock(async () => {
      calls++
      return new Response('nope', { status: 503 })
    }) as unknown as typeof fetch
    const result = await processJob({ id: 'job-1', kind: 'invoice', payload: {} })
    expect(result.ok).toBe(false)
    expect(calls).toBe(4)
  })
})
