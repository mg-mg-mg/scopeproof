/**
 * Offline tests: no network, no API key. They cover the parts that decide whether
 * a published number means anything — the answer key, the citation check, the
 * parser and the retriever.
 */

import { describe, expect, it } from 'bun:test'
import { loadControlled, serialize } from '../src/corpus.ts'
import { buildIndex, retrieve, retrieveFromIndex, tokenize } from '../src/retrieve.ts'
import { checkCitation, parseAnswer, repairJson, resolveGold, score } from '../src/score.ts'
import type { Answer, GoldItem } from '../src/types.ts'

const sources = loadControlled()

describe('ground truth', () => {
  it('resolves an anchor to its exact line', () => {
    const item: GoldItem = { path: 'packages/config/src/defaults.ts', contains: 'export const DEFAULT_RETRY_COUNT = 3', role: 'r' }
    const resolved = resolveGold(sources, item)
    expect(resolved.line).toBeGreaterThan(0)
    expect(sources.find((s) => s.path === item.path)?.lines[resolved.line - 1]).toContain('DEFAULT_RETRY_COUNT = 3')
  })

  it('rejects an anchor that does not exist', () => {
    expect(() => resolveGold(sources, { path: 'packages/config/src/defaults.ts', contains: 'DOES_NOT_EXIST', role: 'r' })).toThrow()
  })

  it('rejects an ambiguous anchor', () => {
    expect(() => resolveGold(sources, { path: 'packages/config/src/defaults.ts', contains: 'export const', role: 'r' })).toThrow(/ambiguous/)
  })

  it('only anchors lines that exist in the frozen corpus', () => {
    const resolved = resolveGold(sources, { path: 'packages/plugins/src/registry.ts', contains: 'registerPlugin(retryPlugin)', role: 'r' })
    expect(sources.find((s) => s.path === 'packages/plugins/src/registry.ts')?.lines[resolved.line - 1]).toContain('registerPlugin')
  })
})

describe('citation validity', () => {
  const source = sources.find((s) => s.path === 'packages/config/src/defaults.ts')
  it('accepts a verbatim quote at the cited line', () => {
    const line = source?.lines.findIndex((l) => l.includes('DEFAULT_RETRY_COUNT = 3')) ?? -1
    const check = checkCitation(sources, { path: 'packages/config/src/defaults.ts', line: line + 1, quote: 'export const DEFAULT_RETRY_COUNT = 3', why: '' })
    expect(check.valid).toBe(true)
  })

  it('rejects a quote that lives somewhere else', () => {
    const check = checkCitation(sources, { path: 'packages/config/src/defaults.ts', line: 1, quote: 'export const DEFAULT_RETRY_COUNT = 3', why: '' })
    expect(check.valid).toBe(false)
  })

  it('rejects a path outside the corpus', () => {
    const check = checkCitation(sources, { path: 'nope.ts', line: 1, quote: 'anything at all', why: '' })
    expect(check.valid).toBe(false)
  })
})

describe('answer parsing', () => {
  it('parses a fenced JSON answer', () => {
    const content = 'Here you go\n```json\n{"answer":"x","affected":[{"path":"a.ts","line":3,"quote":"q","why":"w"}],"citations":[]}\n```'
    const parsed = parseAnswer(content)
    expect(parsed?.affected.length).toBe(1)
    expect(parsed?.affected[0]?.line).toBe(3)
  })

  it('repairs an answer that was cut off mid-item', () => {
    const truncated = '{"answer":"x","affected":[{"path":"a.ts","line":3,"quote":"q","why":"w"},{"path":"b.ts","line":9,"quote":"q2","why":"w2"}'
    const repaired = repairJson(truncated)
    expect(repaired).not.toBeNull()
    const parsed = parseAnswer(truncated)
    expect(parsed?.affected.length).toBe(2)
  })

  it('drops items whose line is not a positive integer', () => {
    for (const line of [0, 1.5, '1xyz', -3]) {
      const content = JSON.stringify({ answer: 'x', affected: [{ path: 'a.ts', line, quote: 'q', why: '' }], citations: [] })
      expect(parseAnswer(content)).toBeNull()
    }
    const ok = JSON.stringify({ answer: 'x', affected: [{ path: 'a.ts', line: '7', quote: 'q', why: '' }], citations: [] })
    expect(parseAnswer(ok)?.affected[0]?.line).toBe(7)
  })

  it('returns null when there is nothing to parse', () => {
    expect(parseAnswer('I could not find anything.')).toBeNull()
  })
})

describe('scoring', () => {
  const gold = resolveGold(sources, { path: 'packages/config/src/defaults.ts', contains: 'export const DEFAULT_RETRY_COUNT = 3', role: 'r' })

  it('counts a call site cited inside the line tolerance', () => {
    const answer: Answer = {
      answer: 'x',
      affected: [{ path: gold.path, line: gold.line + 1, quote: 'export const DEFAULT_RETRY_COUNT = 3', why: '' }],
      citations: [],
    }
    const result = score(sources, [gold], answer, [gold.path])
    expect(result.recall).toBe(1)
    expect(result.precision).toBe(1)
    expect(result.evidenceComplete).toBe(1)
  })

  it('does not count a site cited far from the gold line', () => {
    const answer: Answer = {
      answer: 'x',
      affected: [{ path: gold.path, line: gold.line + 9, quote: 'export const DEFAULT_TIMEOUT_MS = 5_000', why: '' }],
      citations: [],
    }
    const result = score(sources, [gold], answer, [gold.path])
    expect(result.recall).toBe(0)
    expect(result.missing.length).toBe(1)
  })

  it('separates precision from recall when the model over-cites', () => {
    const answer: Answer = {
      answer: 'x',
      affected: [
        { path: gold.path, line: gold.line, quote: 'export const DEFAULT_RETRY_COUNT = 3', why: '' },
        { path: 'packages/config/src/loader.ts', line: 13, quote: 'const retries = Number.parseInt', why: '' },
      ],
      citations: [],
    }
    const result = score(sources, [gold], answer, [gold.path])
    expect(result.recall).toBe(1)
    expect(result.precision).toBe(0.5)
  })
})

describe('citation accounting', () => {
  const gold = resolveGold(sources, { path: 'packages/config/src/defaults.ts', contains: 'export const DEFAULT_RETRY_COUNT = 3', role: 'r' })
  it('checks every supplied quote, including a second one at the same location', () => {
    const answer: Answer = {
      answer: 'x',
      affected: [{ path: gold.path, line: gold.line, quote: 'export const DEFAULT_RETRY_COUNT = 3', why: '' }],
      citations: [{ path: gold.path, line: gold.line, quote: 'an invented sentence that is not in the file', why: '' }],
    }
    const result = score(sources, [gold], answer, [gold.path])
    expect(result.citationsCount).toBe(2)
    expect(result.citationsValid).toBe(1)
    expect(result.invalidCitations.length).toBe(1)
    expect(result.recall).toBe(1)
  })
})

describe('retrieval', () => {
  it('tokenises camelCase and snake_case identifiers', () => {
    expect(tokenize('DEFAULT_RETRY_COUNT')).toEqual(['default', 'retry', 'count'])
  })

  it('ranks the chunk that contains the answer above the rest', () => {
    const hits = retrieve(sources, 'DEFAULT_RETRY_COUNT declared value packages/config/src/defaults.ts', 3)
    expect(hits[0]?.path).toBe('packages/config/src/defaults.ts')
  })

  it('gives the same ranking twice for the same index', () => {
    const index = buildIndex(sources)
    const a = retrieveFromIndex(index, 'where is the retry default declared', 5)
    const b = retrieveFromIndex(index, 'where is the retry default declared', 5)
    expect(a).toEqual(b)
  })

  it('serialises spans with their original line numbers', () => {
    const text = serialize(sources, [{ path: 'packages/config/src/defaults.ts', startLine: 8, endLine: 10 }])
    expect(text).toContain('=== FILE: packages/config/src/defaults.ts ===')
    expect(text).toContain('8: ')
    expect(text).not.toContain('1: /**')
  })
})
