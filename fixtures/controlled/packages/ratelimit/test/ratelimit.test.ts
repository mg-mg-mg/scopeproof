import { describe, expect, it } from 'bun:test'
import { createWindowPlan, describeWindowPlan } from '../src/windowPlan'

describe('ratelimit request throttling', () => {
  it('accepts work while the limit allows it', () => {
    const plan = createWindowPlan({ window: 2 })
    expect(plan.consume({ id: 'a' }).accepted).toBe(true)
    expect(plan.consume({ id: 'b' }).accepted).toBe(true)
    expect(plan.consume({ id: 'c' }).accepted).toBe(false)
  })

  it('describes its configuration', () => {
    expect(describeWindowPlan()).toContain('ratelimit.')
  })
})
