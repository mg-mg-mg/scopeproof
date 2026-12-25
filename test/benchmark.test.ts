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
import { join, resolve } from 'node:path'
import { loadCorpus } from '../src/corpus.ts'
import { isRepoMode, defaultSpecs, parseArgs } from '../src/run.ts'
import { parseAnswer, resolveCase, score } from '../src/score.ts'
import type { CaseDef, Manifest, Results } from '../src/types.ts'

const PROJECT_ROOT = resolve(import.meta.dir, '..')
const cases = (JSON.parse(readFileSync(join(PROJECT_ROOT, 'fixtures/cases.json'), 'utf8')) as { cases: CaseDef[] }).cases
const results = JSON.parse(readFileSync(join(PROJECT_ROOT, 'results/results.json'), 'utf8')) as Results
const manifest = JSON.parse(readFileSync(join(PROJECT_ROOT, 'results/manifest.json'), 'utf8')) as Manifest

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

  it('keeps the stored plan, the recorded plan and the generated plan identical', async () => {
    const { defaultSpecs } = await import('../src/run.ts')
    const key = (p: { caseId: string; arm: string; repeat: number; topK: number }): string => `${p.caseId}|${p.arm}|${p.repeat}|${p.topK}`
    const generated = defaultSpecs(cases).map(key).sort()
    const recorded = results.records.map(key).sort()
    const stored = manifest.plan.map(key).sort()
    expect(recorded).toEqual(generated)
    expect(stored).toEqual(generated)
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
        expect(recomputed).toEqual(record.score)
      }
    }
  })

  it('recomputes the real-repository scores when the pinned checkout is present', () => {
    const dir = process.env['HONO_DIR'] ?? '.cache/hono'
    if (!existsSync(dir)) return
    const sources = loadCorpus('hono')
    for (const def of cases.filter((c) => c.corpus === 'hono')) {
      const gold = resolveCase(sources, def)
      for (const record of results.records.filter((r) => r.caseId === def.id)) {
        const parsed = record.attempt.ok ? parseAnswer(record.attempt.content) : null
        const recomputed = parsed ? score(sources, gold, parsed, def.requiredPaths) : null
        expect(recomputed).toEqual(record.score)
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

  it('recomputes the generic demo from its stored answers and spans', () => {
    const demo = JSON.parse(readFileSync(join(PROJECT_ROOT, 'docs/repo-demo.json'), 'utf8')) as {
      head: string
      files: number
      chars: number
      retrieval: { promptTokens: number; items: number; quotesValid: number; quotesInvalid: number; verified: { path: string; line: number }[]; spans: { path: string; startLine: number; endLine: number }[] }
      full: { promptTokens: number; items: number; quotesValid: number; quotesInvalid: number; verified: { path: string; line: number }[] }
      coverage: { total: number; covered: number; ratio: number | null; unseen: { path: string; line: number }[] }
      agreement: { both: number; retrievalOnly: number; fullOnly: number }
      costRatio: number
    }
    expect(demo.head).toMatch(/^[0-9a-f]{40}$/)
    expect(demo.files).toBeGreaterThan(0)
    expect(demo.chars).toBeGreaterThan(0)
    expect(demo.full.quotesValid + demo.full.quotesInvalid).toBe(demo.full.items)
    expect(demo.retrieval.quotesValid + demo.retrieval.quotesInvalid).toBe(demo.retrieval.items)
    expect(demo.costRatio).toBeCloseTo(demo.full.promptTokens / demo.retrieval.promptTokens, 2)

    // Coverage recomputed from the stored verified locations and the stored spans.
    const seen = (path: string, line: number): boolean =>
      demo.retrieval.spans.some((s) => s.path === path && line >= s.startLine && line <= s.endLine)
    const covered = demo.full.verified.filter((i) => seen(i.path, i.line)).length
    expect(demo.coverage.total).toBe(demo.full.verified.length)
    expect(demo.coverage.covered).toBe(covered)
    expect(demo.coverage.ratio).toBeCloseTo(covered / demo.full.verified.length, 3)
    expect(demo.coverage.unseen.length).toBe(demo.full.verified.length - covered)

    // Agreement recomputed one-to-one on the stored verified lists.
    const byPosition = (a: { path: string; line: number }, b: { path: string; line: number }): number => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1)
    const full = [...demo.full.verified].sort(byPosition)
    const used = new Set<number>()
    let both = 0
    for (const item of [...demo.retrieval.verified].sort(byPosition)) {
      const at = full.findIndex((c, i) => !used.has(i) && c.path === item.path && Math.abs(c.line - item.line) <= 2)
      if (at >= 0) {
        used.add(at)
        both++
      }
    }
    expect(demo.agreement.both).toBe(both)
    expect(demo.agreement.both + demo.agreement.retrievalOnly).toBe(demo.retrieval.verified.length)
    expect(demo.agreement.both + demo.agreement.fullOnly).toBe(demo.full.verified.length)
  })

  it('cannot route a --repo invocation into the paid benchmark', () => {
    expect(isRepoMode(['--repo', '.', '--question', 'q'])).toBe(true)
    expect(isRepoMode(['--repo=.', '--question', 'q'])).toBe(true)
    expect(isRepoMode(['--default-plan'])).toBe(false)
    // And if it ever reaches the benchmark parser, that parser refuses it.
    expect(() => parseArgs(['--repo=.', '--question', 'q'])).toThrow(/unknown option --repo=/)
  })

  it('keeps the stored manifest in step with the fixture cases', () => {
    expect(manifest.cases).toEqual(cases)
    expect(Object.keys(manifest.gold).sort()).toEqual(cases.map((c) => c.id).sort())
    for (const def of cases) expect(manifest.gold[def.id]?.length).toBe(def.gold.length)
  })

  it('rejects malformed integers in the benchmark parser too', () => {
    expect(() => parseArgs(['--top-k', '3.5'])).toThrow(/whole number/)
    expect(() => parseArgs(['--repeat', '5oops'])).toThrow(/whole number/)
    expect(() => parseArgs(['--repeat-index', 'x'])).toThrow(/whole number/)
    expect(() => parseArgs(['--concurrency', '9'])).toThrow(/between 1 and 6/)
  })

  it('refuses to combine --default-plan with options it would silently ignore', () => {
    expect(() => parseArgs(['--default-plan', '--arm', 'retrieval'])).toThrow(/--default-plan already fixes the plan/)
    expect(() => parseArgs(['--default-plan', '--top-k', '1'])).toThrow(/--default-plan already fixes the plan/)
    expect(() => parseArgs(['--default-plan', '--case', 'M1'])).toThrow(/--default-plan already fixes the plan/)
  })

  it('records both retrieval budgets for a fresh default plan', async () => {
    const { defaultSpecs, retrievalBudgets } = await import('../src/run.ts')
    expect(retrievalBudgets(defaultSpecs(cases), 8)).toEqual({ topK: 8, sensitivityTopK: 20 })
    expect(retrievalBudgets([{ caseId: 'D1', arm: 'retrieval', repeat: 1, topK: 8 }], 8)).toEqual({ topK: 8 })
  })
})
