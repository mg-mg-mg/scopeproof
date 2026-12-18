import { describe, expect, it } from 'bun:test'
import { createAccessTokenPlan, describeAccessTokenPlan } from '../src/accessTokenPlan'

describe('auth token lifecycle', () => {
  it('accepts work while the limit allows it', () => {
    const plan = createAccessTokenPlan({ accessToken: 2 })
    expect(plan.refresh({ id: 'a' }).accepted).toBe(true)
    expect(plan.refresh({ id: 'b' }).accepted).toBe(true)
    expect(plan.refresh({ id: 'c' }).accepted).toBe(false)
  })

  it('describes its configuration', () => {
    expect(describeAccessTokenPlan()).toContain('auth.')
  })
})
