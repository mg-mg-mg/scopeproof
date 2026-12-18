/**
 * Ground truth, answer parsing and scoring.
 *
 * Gold entries are stored as "the line that contains this exact string" instead of
 * a hard-coded line number, so the truth survives any edit of the fixture and is
 * checked fresh on every run: a string that is missing, or that appears twice, is a
 * hard error rather than a silently wrong line.
 */

import type { Answer, AnswerItem, CaseDef, CaseScore, GoldItem, GoldResolution, Source } from './types.ts'

export const LINE_TOLERANCE = 2

export function normaliseLine(line: string): string {
  return line.replace(/\s+/g, ' ').trim()
}

/** Strip the "123: " serialisation prefix a model may copy along with the quote. */
function stripPrefix(text: string): string {
  return normaliseLine(text.replace(/^\s*\d+:\s?/, ''))
}

export function resolveGold(sources: Source[], item: GoldItem): GoldResolution {
  const source = sources.find((s) => s.path === item.path)
  if (!source) throw new Error(`gold path not in corpus: ${item.path}`)
  const needle = normaliseLine(item.contains)
  const matches: number[] = []
  for (let i = 0; i < source.lines.length; i++) {
    if (normaliseLine(source.lines[i] ?? '').includes(needle)) matches.push(i + 1)
  }
  if (matches.length === 0) throw new Error(`gold string not found in ${item.path}: ${item.contains}`)
  if (matches.length > 1) {
    throw new Error(`gold string is ambiguous in ${item.path} (lines ${matches.join(', ')}): ${item.contains}`)
  }
  return { path: item.path, line: matches[0] as number, role: item.role }
}

export function resolveCase(sources: Source[], def: CaseDef): GoldResolution[] {
  return def.gold.map((item) => resolveGold(sources, item))
}

export function verifyGold(sources: Source[], defs: CaseDef[]): string[] {
  const errors: string[] = []
  for (const def of defs) {
    try {
      const gold = resolveCase(sources, def)
      for (const path of def.requiredPaths) {
        if (!sources.some((s) => s.path === path)) errors.push(`${def.id}: requiredPath not in corpus: ${path}`)
      }
      void gold
    } catch (error) {
      errors.push(`${def.id}: ${(error as Error).message}`)
    }
  }
  return errors
}

/**
 * Close a JSON object that the model left unfinished.
 *
 * Truncated answers are repaired by cutting back to the last closed object and
 * appending the missing brackets, so both arms are judged on the items they
 * actually produced. The run record keeps the raw text and flags the repair.
 */
export function repairJson(text: string): string | null {
  const start = text.indexOf('{')
  if (start < 0) return null
  const body = text.slice(start)
  const suffixes = ['', '}', ']}', '}]}', '}]]}', ']}]]}', '}]}]}']
  const cuts: number[] = []
  for (let i = body.length - 1; i > 0 && cuts.length < 400; i--) {
    if (body[i] === '}') cuts.push(i + 1)
  }
  for (const cut of cuts) {
    const head = body.slice(0, cut)
    for (const suffix of suffixes) {
      const candidate = `${head}${suffix}`
      try {
        const value: unknown = JSON.parse(candidate)
        const answer = coerceAnswer(value)
        if (answer) return candidate
      } catch {
        // keep trying
      }
    }
  }
  return null
}

/** Pull the first JSON object out of a model answer, tolerating fences and prose. */
export function parseAnswer(content: string): Answer | null {
  const text = content.trim()
  const candidates: string[] = []
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  if (fenced?.[1]) candidates.push(fenced[1].trim())
  candidates.push(text)
  const first = text.indexOf('{')
  const last = text.lastIndexOf('}')
  if (first >= 0 && last > first) candidates.push(text.slice(first, last + 1))

  for (const candidate of candidates) {
    try {
      const value: unknown = JSON.parse(candidate)
      const answer = coerceAnswer(value)
      if (answer) return answer
    } catch {
      // try the next candidate
    }
  }
  for (const candidate of candidates) {
    const repaired = repairJson(candidate)
    if (!repaired) continue
    try {
      const answer = coerceAnswer(JSON.parse(repaired))
      if (answer) return answer
    } catch {
      // give up on this candidate
    }
  }
  return null
}

function coerceItems(value: unknown): AnswerItem[] {
  if (!Array.isArray(value)) return []
  const items: AnswerItem[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const path = typeof record['path'] === 'string' ? record['path'].replace(/^\.\//, '') : ''
    const rawLine = record['line'] ?? record['lines']
    // A line number is a positive integer. `0`, `1.5` and `"1xyz"` are not coordinates, and
    // accepting them would let an item earn recall while failing citation validity.
    const line = typeof rawLine === 'number'
      ? (Number.isInteger(rawLine) && rawLine >= 1 ? rawLine : Number.NaN)
      : (/^\d+$/.test(String(rawLine ?? '')) ? Number.parseInt(String(rawLine), 10) : Number.NaN)
    if (path === '' || !Number.isInteger(line) || line < 1) continue
    items.push({
      path,
      line,
      quote: typeof record['quote'] === 'string' ? record['quote'] : '',
      why: typeof record['why'] === 'string' ? record['why'] : '',
    })
  }
  return items
}

function coerceAnswer(value: unknown): Answer | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  const affected = coerceItems(record['affected'])
  const citations = coerceItems(record['citations'])
  const text = typeof record['answer'] === 'string' ? record['answer'] : ''
  if (affected.length === 0 && citations.length === 0) return null
  return { answer: text, affected, citations }
}

function dedupe(items: AnswerItem[]): AnswerItem[] {
  const seen = new Set<string>()
  const out: AnswerItem[] = []
  for (const item of items) {
    const key = `${item.path}:${item.line}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

export interface CitationCheck {
  valid: boolean
  reason: string
}

/** Does `quote` actually exist at (or immediately after) `path:line` in the frozen corpus? */
export function checkCitation(sources: Source[], item: AnswerItem): CitationCheck {
  const source = sources.find((s) => s.path === item.path)
  if (!source) return { valid: false, reason: 'path not in corpus' }
  if (!Number.isInteger(item.line) || item.line < 1 || item.line > source.lines.length) {
    return { valid: false, reason: 'line out of range' }
  }
  const quote = stripPrefix(item.quote)
  if (quote.length < 4) return { valid: false, reason: 'empty or too short quote' }
  // A quote may start on the cited line or up to two lines before it, and may run
  // up to three lines past it: models cite the first line of a statement, or a
  // sentence that wraps. Anything outside that window is an invalid citation.
  // The window is the cited line plus the two before and three after it. Nothing else
  // counts: a quote that merely contains the line is not evidence that the text is there.
  const window = source.lines.slice(Math.max(0, item.line - 3), Math.min(source.lines.length, item.line + 3))
  const windowText = normaliseLine(window.map((line) => line.replace(/^\s*\d+:\s?/, '')).join(' '))
  if (windowText.includes(quote)) return { valid: true, reason: 'quote found in cited window' }
  return { valid: false, reason: 'quote does not appear at the cited line' }
}

/**
 * Maximum one-to-one matching between answer locations and anchors.
 *
 * A location can satisfy at most one anchor, and an anchor at most one location, so a
 * citation that happens to sit between two anchors cannot earn both. The assignment is
 * maximum-cardinality and deterministic: candidate lists put exact line matches first and
 * items with fewer candidates are assigned first.
 */
export function matchAnswers(gold: GoldResolution[], items: AnswerItem[]): { matchedGold: Set<number>; matchedAnswers: number } {
  const unique = dedupe([...items].sort((a, b) => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1)))
  const candidates = unique.map((item) => {
    const exact: number[] = []
    const near: number[] = []
    for (let i = 0; i < gold.length; i++) {
      const expected = gold[i] as GoldResolution
      if (item.path !== expected.path) continue
      if (item.line === expected.line) exact.push(i)
      else if (Math.abs(item.line - expected.line) <= LINE_TOLERANCE) near.push(i)
    }
    return [...exact, ...near]
  })
  const order = candidates
    .map((list, index) => ({ index, size: list.length }))
    .filter((entry) => entry.size > 0)
    .sort((a, b) => a.size - b.size || a.index - b.index)
    .map((entry) => entry.index)

  const goldToItem = new Map<number, number>()
  const assign = (itemIndex: number, seen: Set<number>): boolean => {
    for (const anchor of candidates[itemIndex] ?? []) {
      if (seen.has(anchor)) continue
      seen.add(anchor)
      const owner = goldToItem.get(anchor)
      if (owner === undefined || assign(owner, seen)) {
        goldToItem.set(anchor, itemIndex)
        return true
      }
    }
    return false
  }
  for (const itemIndex of order) assign(itemIndex, new Set())
  return { matchedGold: new Set(goldToItem.keys()), matchedAnswers: goldToItem.size }
}

export function score(
  sources: Source[],
  gold: GoldResolution[],
  answer: Answer | null,
  requiredPaths: string[] = [],
): CaseScore {
  // A model may put the answer location in `affected` or in `citations`; both are
  // answers to "where is it", so both count, and both are citation-checked.
  const supplied = [...(answer?.affected ?? []), ...(answer?.citations ?? [])]
  const affected = dedupe(supplied)
  const citations: AnswerItem[] = []

  const matching = matchAnswers(gold, affected)
  const matchedGold = matching.matchedGold
  const matchedAnswered = matching.matchedAnswers

  const goldPaths = new Set(gold.map((g) => g.path))
  const answeredPaths = new Set(affected.map((item) => item.path))
  const matchedFiles = [...goldPaths].filter((path) => answeredPaths.has(path)).length

  const citedPaths = new Set([...affected, ...citations].map((item) => item.path))

  let citationsValid = 0
  const invalidCitations: CaseScore['invalidCitations'] = []
  // Every supplied quote is checked, including a duplicate location with a second,
  // invented quote: deduplicating first would hide it.
  for (const item of [...supplied, ...citations]) {
    const check = checkCitation(sources, item)
    if (check.valid) citationsValid++
    else invalidCitations.push({ path: item.path, line: item.line, quote: item.quote, reason: check.reason })
  }
  const citationsCount = supplied.length + citations.length

  const required = requiredPaths.length > 0 ? requiredPaths : [...goldPaths]
  const evidenceComplete =
    required.length === 0 ? 0 : required.filter((path) => citedPaths.has(path)).length / required.length

  return {
    recall: gold.length === 0 ? 0 : matchedGold.size / gold.length,
    precision: affected.length === 0 ? 0 : matchedAnswered / affected.length,
    fileRecall: goldPaths.size === 0 ? 0 : matchedFiles / goldPaths.size,
    evidenceComplete,
    citationValidRate: citationsCount === 0 ? 0 : citationsValid / citationsCount,
    goldCount: gold.length,
    matchedGold: matchedGold.size,
    answeredCount: affected.length,
    matchedAnswered,
    citationsCount,
    citationsValid,
    missing: gold.filter((_, i) => !matchedGold.has(i)),
    invalidCitations,
  }
}

export function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000
}
