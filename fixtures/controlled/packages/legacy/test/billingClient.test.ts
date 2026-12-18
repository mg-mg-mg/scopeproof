import { describe, expect, it, mock } from 'bun:test'
import { createBillingClient } from '../src/billingClient'

describe('billing client', () => {
  it('keeps the legacy retry budget on failure', async () => {
    globalThis.fetch = mock(async () => new Response('nope', { status: 500 })) as unknown as typeof fetch
    const client = createBillingClient({ endpoint: 'https://billing.example/charge' })
    const result = await client.charge(1200)
    expect(result.attempts).toBe(4)
  })
})
