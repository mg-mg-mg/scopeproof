import { expect, it } from 'bun:test'
import { retryPlugin } from '../src/retryPlugin'

it('reports the resolved retry budget', async () => {
  const stage = await retryPlugin.run({ requestId: 'req-1', payload: null, attempt: 0 })
  expect(stage.status).toBe('ok')
  expect(stage.detail).toContain('budget 3')
})
