/**
 * Offline tests for generic `--repo` mode: loading, caps, CLI parsing, and the
 * gold-free coverage measure. No network, no API key, no model call.
 */

import { describe, expect, it } from 'bun:test'
import { rmSync, writeFileSync } from 'node:fs'
import { agreementOf, coverageOf, parseRepoArgs, readGold, spanCovers } from '../src/compare.ts'
import { isRemote, loadRepo, repoSlug } from '../src/repo.ts'
import { resolveGold } from '../src/score.ts'
import type { Answer, GoldItem, Span } from '../src/types.ts'

const CONTROLLED = 'fixtures/controlled'

describe('generic repository loading', () => {
  const loaded = loadRepo(CONTROLLED)

  it('reads the controlled tree as an arbitrary repository', () => {
    expect(loaded.info.files).toBe(101)
    expect(loaded.info.chars).toBeGreaterThan(50_000)
    expect(loaded.info.truncated).toBe(false)
    expect(loaded.info.exts).toContain('ts')
  })

  it('sorts paths so a truncated read is deterministic', () => {
    const paths = loaded.sources.map((s) => s.path)
    expect([...paths].sort()).toEqual(paths)
  })

  it('records a line-indexed copy of every file', () => {
    const first = loaded.sources[0]
    expect(first).toBeDefined()
    expect(first?.lines.length).toBeGreaterThan(0)
    expect(first?.lines[0]).toBe((first?.text ?? '').split('\n')[0] as string)
  })

  it('applies an explicit extension filter', () => {
    const tsOnly = loadRepo(CONTROLLED, { exts: ['ts'] })
    expect(tsOnly.info.files).toBe(loaded.sources.filter((s) => s.path.endsWith('.ts')).length)
    expect(tsOnly.sources.every((s) => s.path.endsWith('.ts'))).toBe(true)
    expect(tsOnly.info.files).toBeLessThan(loaded.info.files)
    // The controlled fixture has no .tsx files, so asking for only those must fail loudly.
    expect(() => loadRepo(CONTROLLED, { exts: ['tsx'] })).toThrow(/no matching source files/)
  })

  it('cuts at --max-files and says the tree was truncated', () => {
    const capped = loadRepo(CONTROLLED, { maxFiles: 10 })
    expect(capped.info.files).toBe(10)
    expect(capped.info.truncated).toBe(true)
    expect(capped.info.skipped.overFileCap).toBe(91)
    expect(capped.warnings.join(' ')).toContain('size cap reached')
  })

  it('cuts at --max-chars and says the tree was truncated', () => {
    const capped = loadRepo(CONTROLLED, { maxChars: 5_000 })
    expect(capped.info.chars).toBeLessThanOrEqual(5_000)
    expect(capped.info.truncated).toBe(true)
    expect(capped.info.skipped.overCharCap).toBeGreaterThan(0)
  })

  it('rejects a path that is not there', () => {
    expect(() => loadRepo('no/such/dir')).toThrow(/does not exist/)
  })

  it('recognises remote targets and local ones', () => {
    expect(isRemote('https://github.com/honojs/hono.git')).toBe(true)
    expect(isRemote('git@github.com:honojs/hono.git')).toBe(true)
    expect(isRemote('fixtures/controlled')).toBe(false)
    expect(isRemote('/abs/path')).toBe(false)
  })

  it('builds a stable artefact name from the origin and commit', () => {
    const slug = repoSlug({
      target: 'https://github.com/expressjs/express.git',
      path: '/tmp/x',
      source: 'clone',
      head: 'abcdef1234567890',
      dirty: false,
      origin: 'https://github.com/expressjs/express.git',
      ref: null,
      files: 1,
      chars: 1,
      estTokens: 1,
      exts: ['ts'],
      skipped: { tooLarge: 0, overFileCap: 0, overCharCap: 0 },
      truncated: false,
    })
    expect(slug).toBe('express-abcdef1')
  })
})

describe('generic CLI', () => {
  it('requires --repo and --question', () => {
    expect(() => parseRepoArgs(['--question', 'x'])).toThrow(/--repo is required/)
    expect(() => parseRepoArgs(['--repo', '.'])).toThrow(/--question is required/)
  })

  it('rejects an unknown option instead of silently ignoring it', () => {
    expect(() => parseRepoArgs(['--repo', '.', '--question', 'q', '--case', 'M1'])).toThrow(/unknown option --case/)
  })

  it('parses the documented invocation', () => {
    const options = parseRepoArgs(['--repo', 'https://github.com/honojs/hono.git', '--ref', 'aa9467b', '--question', 'Who reads the retry default?', '--top-k', '12', '--out', 'tmp/x'])
    expect(options.repo).toContain('hono')
    expect(options.ref).toBe('aa9467b')
    expect(options.topK).toBe(12)
    expect(options.arms).toEqual(['retrieval', 'full'])
    expect(options.out).toBe('tmp/x')
  })

  it('keeps the published defaults', () => {
    const options = parseRepoArgs(['--repo', '.', '--question', 'q'])
    expect(options.topK).toBe(8)
    expect(options.maxFiles).toBe(1200)
    expect(options.maxChars).toBe(2_400_000)
    expect(options.dryRun).toBe(false)
  })

  it('rejects flags that only mean something in the other mode', () => {
    expect(() => parseRepoArgs(['--repo', '.', '--question', 'q', '--arm', 'full', '--top-k', '8'])).toThrow(/--top-k only applies/)
    expect(() => parseRepoArgs(['--repo', '.', '--question', 'q', '--arm', 'nope'])).toThrow(/--arm must be/)
  })
})

describe('optional answer key', () => {
  it('reads anchors from a bare array or an object with requiredPaths', () => {
    const path = `.cache/test-gold-${process.pid}.json`
    writeFileSync(path, JSON.stringify({ gold: [{ path: 'packages/config/src/defaults.ts', contains: 'DEFAULT_RETRY_COUNT = 3', role: 'default' }], requiredPaths: ['packages/config/src/defaults.ts'] }))
    const gold = readGold(path)
    expect(gold.gold.length).toBe(1)
    expect(gold.requiredPaths).toEqual(['packages/config/src/defaults.ts'])
    const sources = loadRepo(CONTROLLED).sources
    expect(resolveGold(sources, gold.gold[0] as GoldItem).line).toBeGreaterThan(0)
    writeFileSync(path, JSON.stringify([{ path: 'a.ts', contains: 'x' }]))
    expect(readGold(path).gold.length).toBe(1)
    rmSync(path)
  })

  it('rejects a key whose anchors do not exist', () => {
    const path = `.cache/test-gold-bad-${process.pid}.json`
    writeFileSync(path, JSON.stringify([{ path: 'packages/config/src/defaults.ts', contains: 'NO_SUCH_STRING' }]))
    const sources = loadRepo(CONTROLLED).sources
    expect(() => resolveGold(sources, readGold(path).gold[0] as GoldItem)).toThrow(/not found/)
    rmSync(path)
  })
})

describe('coverage without ground truth', () => {
  const sources = loadRepo(CONTROLLED).sources
  const defaults = sources.find((s) => s.path === 'packages/config/src/defaults.ts')
  const legacy = sources.find((s) => s.path === 'packages/legacy/src/billingClient.ts')

  const answer: Answer = {
    answer: 'x',
    affected: [
      { path: 'packages/config/src/defaults.ts', line: (defaults?.lines.findIndex((l) => l.includes('DEFAULT_RETRY_COUNT = 3')) ?? 0) + 1, quote: 'export const DEFAULT_RETRY_COUNT = 3', why: 'declaration' },
      { path: 'packages/legacy/src/billingClient.ts', line: (legacy?.lines.findIndex((l) => l.includes('retries: DEFAULT_RETRIES')) ?? 0) + 1, quote: 'retries: DEFAULT_RETRIES,', why: 'call site' },
      // Deliberately invalid: the quote is not at this line.
      { path: 'packages/config/src/defaults.ts', line: 1, quote: 'export const DEFAULT_RETRY_COUNT = 3', why: 'wrong line' },
    ],
    citations: [],
  }

  it('uses only citation-verified locations as the reference set', () => {
    const spans: Span[] = [{ path: 'packages/config/src/defaults.ts', startLine: 1, endLine: 40 }]
    const coverage = coverageOf(answer, spans, sources)
    expect(coverage.total).toBe(2)
    expect(coverage.covered).toBe(1)
    expect(coverage.ratio).toBeCloseTo(0.5, 4)
    expect(coverage.unseen.map((u) => u.path)).toEqual(['packages/legacy/src/billingClient.ts'])
  })

  it('treats a span as covering the same ±2 lines scoring uses', () => {
    expect(spanCovers([{ path: 'a.ts', startLine: 10, endLine: 20 }], 'a.ts', 22)).toBe(true)
    expect(spanCovers([{ path: 'a.ts', startLine: 10, endLine: 20 }], 'a.ts', 23)).toBe(false)
    expect(spanCovers([{ path: 'a.ts', startLine: 10, endLine: 20 }], 'b.ts', 15)).toBe(false)
  })

  it('reports agreement between the two answers', () => {
    const retrieval: Answer = {
      answer: 'y',
      affected: [
        { path: 'packages/config/src/defaults.ts', line: (defaults?.lines.findIndex((l) => l.includes('DEFAULT_RETRY_COUNT = 3')) ?? 0) + 1, quote: 'export const DEFAULT_RETRY_COUNT = 3', why: 'declaration' },
        { path: 'packages/core/src/http.ts', line: 1, quote: '', why: 'invalid, ignored' },
      ],
      citations: [],
    }
    const result = agreementOf(answer, retrieval, sources)
    expect(result.both).toBe(1)
    expect(result.retrievalOnly).toBe(0)
    expect(result.fullOnly).toBe(1)
  })
})
