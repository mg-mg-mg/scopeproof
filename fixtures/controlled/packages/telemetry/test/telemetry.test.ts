import { describe, expect, it } from 'bun:test'
import { createCounterPlan, describeCounterPlan } from '../src/counterPlan'

describe('telemetry metrics and tracing', () => {
  it('accepts work while the limit allows it', () => {
    const plan = createCounterPlan({ counter: 2 })
    expect(plan.record({ id: 'a' }).accepted).toBe(true)
    expect(plan.record({ id: 'b' }).accepted).toBe(true)
    expect(plan.record({ id: 'c' }).accepted).toBe(false)
  })

  it('describes its configuration', () => {
    expect(describeCounterPlan()).toContain('telemetry.')
  })
})
