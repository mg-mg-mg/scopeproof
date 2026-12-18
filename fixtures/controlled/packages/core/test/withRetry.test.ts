import { describe, expect, it } from 'bun:test'
import { withRetry, withRetryOutcome } from '../src/retry/withRetry'

describe('withRetry', () => {
  it('retries three times by default before giving up', async () => {
    let attempts = 0
    await expect(
      withRetry(async () => {
        attempts++
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    expect(attempts).toBe(4)
  })

  it('stops immediately when the caller passes zero retries', async () => {
    let attempts = 0
    await expect(
      withRetry(async () => {
        attempts++
        throw new Error('boom')
      }, { retryCount: 0 }),
    ).rejects.toThrow('boom')
    expect(attempts).toBe(1)
  })

  it('reports the attempt count it used', async () => {
    const outcome = await withRetryOutcome(async () => 'ok', { retryCount: 2 })
    expect(outcome.value).toBe('ok')
    expect(outcome.attempts).toBe(1)
  })
})
