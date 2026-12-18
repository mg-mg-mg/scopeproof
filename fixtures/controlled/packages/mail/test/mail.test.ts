import { describe, expect, it } from 'bun:test'
import { createTemplatePlan, describeTemplatePlan } from '../src/templatePlan'

describe('mail transactional mail', () => {
  it('accepts work while the limit allows it', () => {
    const plan = createTemplatePlan({ template: 2 })
    expect(plan.deliver({ id: 'a' }).accepted).toBe(true)
    expect(plan.deliver({ id: 'b' }).accepted).toBe(true)
    expect(plan.deliver({ id: 'c' }).accepted).toBe(false)
  })

  it('describes its configuration', () => {
    expect(describeTemplatePlan()).toContain('mail.')
  })
})
