import { describe, expect, it } from 'bun:test'
import { createBucketPlan, describeBucketPlan } from '../src/bucketPlan'

describe('storage object storage', () => {
  it('accepts work while the limit allows it', () => {
    const plan = createBucketPlan({ bucket: 2 })
    expect(plan.upload({ id: 'a' }).accepted).toBe(true)
    expect(plan.upload({ id: 'b' }).accepted).toBe(true)
    expect(plan.upload({ id: 'c' }).accepted).toBe(false)
  })

  it('describes its configuration', () => {
    expect(describeBucketPlan()).toContain('storage.')
  })
})
