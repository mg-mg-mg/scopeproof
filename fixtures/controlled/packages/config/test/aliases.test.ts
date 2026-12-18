import { expect, it } from 'bun:test'
import { DEFAULT_RETRIES } from '../src/aliases'
import { DEFAULT_RETRY_COUNT } from '../src/defaults'

it('keeps the compatibility alias in step with the default', () => {
  expect(DEFAULT_RETRIES).toBe(DEFAULT_RETRY_COUNT)
})
