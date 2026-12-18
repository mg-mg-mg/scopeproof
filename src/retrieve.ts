/**
 * The retrieval arm: BM25 over fixed-size line chunks.
 *
 * Everything here is deliberately plain and reproducible: one tokenizer, one
 * chunking rule, one ranking function. A weak retriever would make the comparison
 * meaningless, so the settings are the ordinary defaults used in practice
 * (800-token chunks, 100-token overlap, top-k 8) and are printed in the report.
 */

import { estTokens } from './corpus.ts'
import type { Hit, Source, Span } from './types.ts'

export const CHUNK_TOKENS = 800
export const OVERLAP_TOKENS = 100
export const DEFAULT_TOP_K = 8
export const BM25_K1 = 1.2
export const BM25_B = 0.75

const CHUNK_CHARS = Math.round(CHUNK_TOKENS * 3.6)
const OVERLAP_CHARS = Math.round(OVERLAP_TOKENS * 3.6)

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'do', 'does', 'for', 'from', 'has', 'have',
  'how', 'if', 'in', 'into', 'is', 'it', 'its', 'of', 'on', 'or', 'that', 'the', 'their', 'then',
  'there', 'these', 'this', 'to', 'was', 'were', 'what', 'when', 'which', 'who', 'why', 'will',
  'with', 'would', 'can', 'could', 'should', 'all', 'any', 'each', 'every', 'no', 'not', 'than',
])

/** Lower-case, split camelCase and snake_case, drop stopwords and 1-char terms. */
export function tokenize(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t))
}

interface Chunk extends Span {
  terms: string[]
  length: number
}

export function chunkFile(source: Source): Chunk[] {
  const chunks: Chunk[] = []
  let start = 0
  while (start < source.lines.length) {
    let end = start
    let chars = 0
    while (end < source.lines.length && (chars < CHUNK_CHARS || end === start)) {
      chars += (source.lines[end] ?? '').length + 1
      end++
    }
    const text = source.lines.slice(start, end).join('\n')
    const terms = tokenize(`${source.path} ${text}`)
    chunks.push({ path: source.path, startLine: start + 1, endLine: end, terms, length: terms.length })
    if (end >= source.lines.length) break

    // Step back whole lines until the overlap budget is filled, but always advance.
    let overlapChars = 0
    let next = end
    while (next > start + 1 && overlapChars < OVERLAP_CHARS) {
      next--
      overlapChars += (source.lines[next] ?? '').length + 1
    }
    start = next
  }
  return chunks
}

export interface Index {
  chunks: Chunk[]
  df: Map<string, number>
  avgLength: number
}

export function buildIndex(sources: Source[]): Index {
  const chunks = sources.flatMap(chunkFile)
  const df = new Map<string, number>()
  for (const chunk of chunks) {
    for (const term of new Set(chunk.terms)) df.set(term, (df.get(term) ?? 0) + 1)
  }
  const total = chunks.reduce((sum, c) => sum + c.length, 0)
  return { chunks, df, avgLength: chunks.length === 0 ? 0 : total / chunks.length }
}

export function retrieveFromIndex(index: Index, question: string, k: number): Hit[] {
  const queryTerms = [...new Set(tokenize(question))]
  const n = index.chunks.length
  const scored: Hit[] = []
  for (const chunk of index.chunks) {
    const tf = new Map<string, number>()
    for (const term of chunk.terms) tf.set(term, (tf.get(term) ?? 0) + 1)
    let score = 0
    for (const term of queryTerms) {
      const freq = tf.get(term) ?? 0
      if (freq === 0) continue
      const df = index.df.get(term) ?? 0
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5))
      const norm = BM25_K1 * (1 - BM25_B + (BM25_B * chunk.length) / (index.avgLength || 1))
      score += idf * ((freq * (BM25_K1 + 1)) / (freq + norm))
    }
    if (score > 0) {
      scored.push({ path: chunk.path, startLine: chunk.startLine, endLine: chunk.endLine, rank: 0, score })
    }
  }
  scored.sort((a, b) => (b.score - a.score) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || a.startLine - b.startLine)
  return scored.slice(0, k).map((hit, i) => ({ ...hit, rank: i + 1 }))
}

export function retrieve(sources: Source[], question: string, k = DEFAULT_TOP_K): Hit[] {
  return retrieveFromIndex(buildIndex(sources), question, k)
}

export function retrievedTokens(sources: Source[], hits: Span[]): number {
  const byPath = new Map(sources.map((s) => [s.path, s]))
  let total = 0
  for (const hit of hits) {
    const source = byPath.get(hit.path)
    if (!source) continue
    total += estTokens(source.lines.slice(hit.startLine - 1, hit.endLine).join('\n'))
  }
  return total
}
