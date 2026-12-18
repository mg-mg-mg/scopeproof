/**
 * Integrity guard for the published benchmark.
 *
 * The 28 measured requests are the submission's evidence. Adding a feature, a
 * documentation edit or an answer-key correction must not silently change what was
 * measured, so this test recomputes the scores from the stored raw responses and
 * compares them with what the report shows.
 */

import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { loadCorpus } from '../src/corpus.ts'
import { isRepoMode, defaultSpecs, parseArgs } from '../src/run.ts'
import { parseAnswer, resolveCase, score } from '../src/score.ts'
import type { CaseDef, Manifest, Results } from '../src/types.ts'

const cases = (JSON.parse(readFileSync('fixtures/cases.json', 'utf8')) as { cases: CaseDef[] }).cases
const results = JSON.parse(readFileSync('results/results.json', 'utf8')) as Results
const manifest = JSON.parse(readFileSync('results/manifest.json', 'utf8')) as Manifest

describe('published benchmark integrity', () => {
  it('keeps the eight published cases, their order and their anchors', () => {
    expect(cases.map((c) => c.id)).toEqual(['D1', 'D2', 'M1', 'M2', 'M3', 'M4', 'H1', 'H2'])
    expect(cases.map((c) => c.gold.length)).toEqual([1, 1, 12, 2, 5, 5, 8, 4])
    expect(cases.reduce((sum, c) => sum + c.gold.length, 0)).toBe(38)
  })

  it('keeps the corrected M1 and M4 answer keys', () => {
    const m1 = cases.find((c) => c.id === 'M1')
    const m4 = cases.find((c) => c.id === 'M4')
    expect(m1?.gold.length).toBe(12)
    expect(m1?.gold.some((g) => g.contains === 'const value = await withRetry(async () => {')).toBe(true)
    expect(m4?.gold.length).toBe(5)
    expect(m4?.gold.some((g) => g.path === 'packages/cli/src/commands/sync.ts')).toBe(true)
  })

  it('keeps the default plan at exactly 28 requests with two retrieval budgets', async () => {
    const specs = defaultSpecs(cases)
    expect(specs.length).toBe(28)
    expect(specs.filter((s) => s.topK === 20).length).toBe(4)
    expect(specs.filter((s) => s.topK === 8).length).toBe(12)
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
    const planKeys = manifest.plan.map((p) => `${p.caseId}|${p.arm}|${p.repeat}|${p.topK}`).sort()
    const recordKeys = results.records.map((r) => `${r.caseId}|${r.arm}|${r.repeat}|${r.topK}`).sort()
    expect(recordKeys).toEqual(planKeys)
    expect(manifest.retrieval.topK).toBe(8)
    expect(manifest.retrieval.sensitivityTopK).toBe(20)
  })

  it('recomputes the controlled scores from the stored responses', () => {
    const sources = loadCorpus('controlled')
    for (const def of cases.filter((c) => c.corpus === 'controlled')) {
      const gold = resolveCase(sources, def)
      for (const record of results.records.filter((r) => r.caseId === def.id)) {
        const parsed = record.attempt.ok ? parseAnswer(record.attempt.content) : null
        const recomputed = parsed ? score(sources, gold, parsed, def.requiredPaths) : null
        expect(recomputed).not.toBeNull()
        expect(recomputed?.recall).toBe(record.score?.recall ?? -1)
        expect(recomputed?.precision).toBe(record.score?.precision ?? -1)
        expect(recomputed?.matchedGold).toBe(record.score?.matchedGold ?? -1)
        expect(recomputed?.citationValidRate).toBe(record.score?.citationValidRate ?? -1)
      }
    }
  })

  it('recomputes the real-repository scores when the pinned checkout is present', () => {
    if (!existsSync('.cache/hono')) return
    const sources = loadCorpus('hono')
    for (const def of cases.filter((c) => c.corpus === 'hono')) {
      const gold = resolveCase(sources, def)
      for (const record of results.records.filter((r) => r.caseId === def.id)) {
        const parsed = record.attempt.ok ? parseAnswer(record.attempt.content) : null
        const recomputed = parsed ? score(sources, gold, parsed, def.requiredPaths) : null
        expect(recomputed?.recall).toBe(record.score?.recall ?? -1)
        expect(recomputed?.matchedGold).toBe(record.score?.matchedGold ?? -1)
      }
    }
  })

  it('keeps the headline numbers the documentation cites', () => {
    const row = (caseId: string, arm: 'full' | 'retrieval', topK: number): number =>
      results.summary.find((r) => r.caseId === caseId && r.arm === arm && r.topK === topK)?.recall ?? -1
    expect(row('M1', 'full', 0)).toBeCloseTo(0.875, 3)
    expect(row('M1', 'retrieval', 8)).toBeCloseTo(0.25, 3)
    expect(row('M1', 'retrieval', 20)).toBeCloseTo(0.3333, 3)
    expect(row('M4', 'full', 0)).toBeCloseTo(0.8, 3)
    expect(row('M4', 'retrieval', 8)).toBeCloseTo(0.6, 3)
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
      agreement: { both: number; retrievalOnly: number; fullOnly: number }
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
    expect(demo.agreement.both + demo.agreement.retrievalOnly).toBe(demo.retrieval.items)
    expect(demo.agreement.both + demo.agreement.fullOnly).toBe(demo.full.items)
  })

  it('cannot route a --repo invocation into the paid benchmark', () => {
    expect(isRepoMode(['--repo', '.', '--question', 'q'])).toBe(true)
    expect(isRepoMode(['--repo=.', '--question', 'q'])).toBe(true)
    expect(isRepoMode(['--default-plan'])).toBe(false)
    // And if it ever reaches the benchmark parser, that parser refuses it.
    expect(() => parseArgs(['--repo=.', '--question', 'q'])).toThrow(/unknown option --repo=/)
  })
})
