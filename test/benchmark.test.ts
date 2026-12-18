/**
 * Integrity guard for the published benchmark.
 *
 * The 28 measured requests are the submission's evidence. Adding a feature must
 * not change the plan, the answer key or the stored records, so those three are
 * asserted here: any accidental edit to fixtures/cases.json, src/run.ts's plan or
 * results/results.json fails `bun test` before it can reach the published report.
 */

import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import type { CaseDef, Manifest, Results } from '../src/types.ts'

const cases = (JSON.parse(readFileSync('fixtures/cases.json', 'utf8')) as { cases: CaseDef[] }).cases
const results = JSON.parse(readFileSync('results/results.json', 'utf8')) as Results
const manifest = JSON.parse(readFileSync('results/manifest.json', 'utf8')) as Manifest

describe('published benchmark integrity', () => {
  it('keeps the eight published cases and their order', () => {
    expect(cases.map((c) => c.id)).toEqual(['D1', 'D2', 'M1', 'M2', 'M3', 'M4', 'H1', 'H2'])
    expect(cases.filter((c) => c.corpus === 'controlled').length).toBe(6)
    expect(cases.filter((c) => c.corpus === 'hono').length).toBe(2)
  })

  it('keeps the corrected M1 answer key at 11 call sites', () => {
    const m1 = cases.find((c) => c.id === 'M1')
    expect(m1?.gold.length).toBe(11)
  })

  it('keeps the default plan at exactly 28 requests', async () => {
    const { defaultSpecs } = await import('../src/run.ts')
    const specs = defaultSpecs(cases)
    expect(specs.length).toBe(28)
    // 8 cases x 2 arms, one extra repeat for the four multi-file cases on both arms,
    // and a top-20 sensitivity run for those four retrieval arms.
    expect(specs.filter((s) => s.topK === 20).length).toBe(4)
    expect(specs.filter((s) => s.repeat === 2).length).toBe(8)
  })

  it('stores 28 measured requests with raw responses and usage', () => {
    expect(results.records.length).toBe(28)
    for (const record of results.records) {
      expect(record.attempt.ok).toBe(true)
      expect(typeof record.attempt.content).toBe('string')
      expect(record.attempt.usage?.prompt_tokens ?? 0).toBeGreaterThan(0)
      expect(record.score).not.toBeNull()
    }
  })

  it('keeps the stored records and the stored plan in step', () => {
    expect(manifest.plan.length).toBe(28)
    const planKeys = manifest.plan.map((p) => `${p.caseId}|${p.arm}|${p.repeat}|${p.topK}`).sort()
    const recordKeys = results.records.map((r) => `${r.caseId}|${r.arm}|${r.repeat}|${r.topK}`).sort()
    expect(recordKeys).toEqual(planKeys)
  })

  it('keeps the headline numbers the documentation cites', () => {
    const row = (caseId: string, arm: 'full' | 'retrieval', topK: number): number =>
      results.summary.find((r) => r.caseId === caseId && r.arm === arm && r.topK === topK)?.recall ?? -1
    expect(row('M1', 'full', 0)).toBeCloseTo(0.9545, 3)
    expect(row('M1', 'retrieval', 8)).toBeCloseTo(0.1818, 3)
    expect(row('M1', 'retrieval', 20)).toBeCloseTo(0.3636, 3)
    expect(row('H1', 'retrieval', 8)).toBeCloseTo(0.625, 3)
    expect(row('H1', 'full', 0)).toBeCloseTo(1, 3)
  })

  it('keeps the generic-mode demo artefact self-consistent', () => {
    const demo = JSON.parse(readFileSync('docs/repo-demo.json', 'utf8')) as {
      head: string
      files: number
      chars: number
      retrieval: { promptTokens: number; items: number; quotesValid: number; quotesInvalid: number }
      full: { promptTokens: number; items: number; quotesValid: number; quotesInvalid: number }
      coverage: { total: number; covered: number; ratio: number; unseen: unknown[] }
      costRatio: number
    }
    expect(demo.head).toMatch(/^[0-9a-f]{40}$/)
    expect(demo.files).toBeGreaterThan(0)
    expect(demo.chars).toBeGreaterThan(0)
    expect(demo.coverage.covered).toBeLessThanOrEqual(demo.coverage.total)
    expect(demo.coverage.total - demo.coverage.covered).toBe(demo.coverage.unseen.length)
    expect(demo.coverage.ratio).toBeCloseTo(demo.coverage.covered / demo.coverage.total, 3)
    expect(demo.costRatio).toBeCloseTo(demo.full.promptTokens / demo.retrieval.promptTokens, 2)
    expect(demo.full.quotesValid + demo.full.quotesInvalid).toBe(demo.full.items)
    expect(demo.retrieval.quotesValid + demo.retrieval.quotesInvalid).toBe(demo.retrieval.items)
  })
})
