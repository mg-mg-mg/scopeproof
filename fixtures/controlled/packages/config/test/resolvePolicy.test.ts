import { describe, expect, it } from 'bun:test'
import { resolvePolicy } from '../src/index'

describe('resolvePolicy', () => {
  it('uses compiled defaults when the caller passes nothing', () => {
    const policy = resolvePolicy()
    expect(policy.retryCount).toBe(3)
    expect(policy.source).toBe('default')
  })

  it('keeps a caller override, including zero', () => {
    const policy = resolvePolicy({ retryCount: 0 })
    expect(policy.retryCount).toBe(0)
    expect(policy.source).toBe('caller')
  })
})
