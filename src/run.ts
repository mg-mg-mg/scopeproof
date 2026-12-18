/**
 * ScopeProof bench CLI.
 *
 * Both arms send the same system prompt, the same question, the same output
 * schema, the same reasoning effort and the same output budget to the same model.
 * The only thing that differs is the context: top-k BM25 chunks, or every file in
 * one request.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { corpusStats, estTokens, loadCorpus, serialize } from './corpus.ts'
import { DEFAULT_TOP_K, buildIndex, retrieveFromIndex, retrievedTokens } from './retrieve.ts'
import { parseAnswer, resolveCase, round4, score, verifyGold } from './score.ts'

/** True when the model's content is already exactly one JSON object. */
export function isStrictJson(content: string): boolean {
  try {
    JSON.parse(content.trim())
    return true
  } catch {
    return false
  }
}
import type {
  Answer,
  Arm,
  Attempt,
  CaseDef,
  CaseScore,
  Manifest,
  Message,
  Results,
  RunRecord,
  Source,
  Span,
  SummaryRow,
  Usage,
} from './types.ts'

const ENDPOINT = 'https://api.subq.ai/v1/chat/completions'
const MODEL = 'subq-savant-1.4'
const REASONING_EFFORT = 'low'
const MAX_TOKENS = 16000
const TEMPERATURE = 1
const REQUEST_TIMEOUT_MS = 280_000

const SYSTEM_PROMPT = [
  'You are a code impact analyst.',
  'You receive a source tree and one question about it.',
  'Answer only from the provided context.',
  'Every claim must cite an exact file path, a 1-based line number, and a verbatim quote from that line.',
].join(' ')

export function messages(context: string, question: string): Message[] {
  const user = [
    'CONTEXT',
    context,
    '',
    'QUESTION',
    question,
    '',
    'Reply with one JSON object and nothing else:',
    '{"answer":"<2-4 sentences>","affected":[{"path":"<path>","line":<1-based line>,"quote":"<verbatim text from that line>","why":"<one sentence>"}],"citations":[{"path":"<path>","line":<1-based line>,"quote":"<verbatim text from that line>","why":"<one sentence>"}]}',
    'For an impact question, "affected" holds EVERY affected call site; a missed call site is worse than an extra one.',
    'For a lookup question, "affected" holds the declaration or documentation location the question asks for.',
    'Put supporting evidence that is not itself one of those locations in "citations".',
  ].join('\n')
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: user },
  ]
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function ask(input: Message[]): Promise<Attempt> {
  const apiKey = process.env['SUBQ_API_KEY']
  if (!apiKey) throw new Error('SUBQ_API_KEY is not set')
  const contextChars = input.reduce((sum, m) => sum + m.content.length, 0)
  const body = {
    model: MODEL,
    messages: input,
    max_tokens: MAX_TOKENS,
    temperature: TEMPERATURE,
    reasoning_effort: REASONING_EFFORT,
  }

  let lastError = ''
  for (let attempt = 1; attempt <= 3; attempt++) {
    const started = Date.now()
    try {
      const response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      const latencyMs = Date.now() - started
      const text = await response.text()
      if (!response.ok) {
        lastError = `HTTP ${response.status}: ${text.slice(0, 400)}`
        const retryable = response.status === 429 || response.status >= 500
        if (!retryable) {
          return failure(lastError, latencyMs, response.status, contextChars)
        }
        await sleep(2000 * attempt)
        continue
      }
      const json = JSON.parse(text) as {
        choices?: { message?: { content?: string }; finish_reason?: string }[]
        usage?: Usage
      }
      const choice = json.choices?.[0]
      return {
        ok: true,
        content: choice?.message?.content ?? '',
        error: null,
        usage: json.usage ?? null,
        latencyMs,
        finishReason: choice?.finish_reason ?? null,
        httpStatus: response.status,
        estContextTokens: estTokens(input.map((m) => m.content).join('')),
        contextChars,
        retrieved: null,
      }
    } catch (error) {
      lastError = (error as Error).message
      await sleep(2000 * attempt)
    }
  }
  return failure(lastError, 0, 0, contextChars)
}

function failure(error: string, latencyMs: number, httpStatus: number, contextChars: number): Attempt {
  return {
    ok: false,
    content: '',
    error,
    usage: null,
    latencyMs,
    finishReason: null,
    httpStatus,
    estContextTokens: 0,
    contextChars,
    retrieved: null,
  }
}

type ArmChoice = Arm | 'both'

interface RunSpec {
  caseId: string
  arm: Arm
  repeat: number
  topK: number
}

function plan(cases: CaseDef[], arms: ArmChoice, caseIds: string, repeat: number, topK: number): RunSpec[] {
  const selected = caseIds === 'all' ? cases : cases.filter((c) => caseIds.split(',').includes(c.id))
  if (selected.length === 0) throw new Error(`no case matches --case ${caseIds}`)
  const out: RunSpec[] = []
  const armList: Arm[] = arms === 'both' ? ['retrieval', 'full'] : [arms]
  for (const def of selected) {
    for (let r = 1; r <= repeat; r++) {
      for (const arm of armList) {
        out.push({ caseId: def.id, arm, repeat: r, topK: arm === 'retrieval' ? topK : 0 })
      }
    }
  }
  return out
}

const VALUE_FLAGS = new Set(['arm', 'case', 'repeat', 'out', 'top-k', 'concurrency', 'repeat-index'])
const BOOLEAN_FLAGS = new Set(['append', 'default-plan'])

export function isRepoMode(argv: string[]): boolean {
  return argv.some((arg) => arg === '--repo' || arg.startsWith('--repo='))
}

export function parseArgs(argv: string[]): { arms: ArmChoice; caseIds: string; repeat: number; out: string; topK: number; append: boolean; defaultPlan: boolean; repeatIndex: number; concurrency: number } {
  const args = new Map<string, string>()
  const flags = new Set<string>()
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] as string
    if (!token.startsWith('--')) throw new Error(`unexpected argument: ${token}`)
    const key = token.slice(2)
    if (BOOLEAN_FLAGS.has(key)) {
      flags.add(key)
      continue
    }
    // An unknown flag is an error, never silently ignored: `--repo=.` once slipped
    // through this parser and would have run the paid benchmark instead.
    if (!VALUE_FLAGS.has(key)) throw new Error(`unknown option --${key} (bench options: ${[...VALUE_FLAGS, ...BOOLEAN_FLAGS].join(', ')})`)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) throw new Error(`--${key} needs a value`)
    args.set(key, next)
    i++
  }
  if (flags.has('default-plan')) {
    const conflicting = ['arm', 'case', 'repeat', 'top-k', 'repeat-index'].filter((key) => args.has(key))
    if (conflicting.length > 0) {
      throw new Error(`--default-plan already fixes the plan; drop ${conflicting.map((k) => `--${k}`).join(', ')}`)
    }
  }
  const arms = (args.get('arm') ?? 'both') as ArmChoice
  if (!['both', 'full', 'retrieval'].includes(arms)) throw new Error(`--arm must be both, full or retrieval`)
  const repeat = wholeInt('repeat', args.get('repeat'), 1, 1)
  const topK = wholeInt('top-k', args.get('top-k'), DEFAULT_TOP_K, 1)
  if (arms === 'full' && args.has('top-k')) throw new Error('--top-k only applies to --arm retrieval')
  const concurrency = wholeInt('concurrency', args.get('concurrency'), 1, 1, 6)
  if (concurrency > 6) throw new Error('--concurrency must be 1-6')
  return {
    arms,
    caseIds: args.get('case') ?? 'all',
    repeat,
    out: args.get('out') ?? 'results/',
    topK,
    append: flags.has('append'),
    defaultPlan: flags.has('default-plan'),
    repeatIndex: wholeInt('repeat-index', args.get('repeat-index'), 0, 0),
    concurrency,
  }
}

/** Whole integers only; `3.5` and `5oops` are rejected instead of being truncated. */
function wholeInt(flag: string, raw: string | undefined, fallback: number, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (raw === undefined) return fallback
  if (!/^\d+$/.test(raw)) throw new Error(`--${flag} must be a whole number, got ${JSON.stringify(raw)}`)
  const value = Number.parseInt(raw, 10)
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`--${flag} must be a whole number between ${min} and ${max}, got ${JSON.stringify(raw)}`)
  }
  return value
}

/** Record both the primary retrieval budget and the sensitivity budget the plan uses. */
export function retrievalBudgets(specs: RunSpec[], fallback: number): { topK: number; sensitivityTopK?: number } {
  const ks = specs.filter((s) => s.topK > 0).map((s) => s.topK)
  if (ks.length === 0) return { topK: fallback }
  const counts = new Map<number, number>()
  for (const k of ks) counts.set(k, (counts.get(k) ?? 0) + 1)
  const primary = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? fallback
  const max = Math.max(...ks)
  return max === primary ? { topK: primary } : { topK: primary, sensitivityTopK: max }
}

export function defaultSpecs(cases: CaseDef[]): RunSpec[] {
  const base = plan(cases, 'both', 'all', 1, DEFAULT_TOP_K)
  const stability = plan(cases.filter((c) => c.corpus === 'controlled' && c.kind === 'multi'), 'both', 'M1,M2,M3,M4', 2, DEFAULT_TOP_K).filter((s) => s.repeat > 1)
  const sensitivity = plan(cases.filter((c) => c.corpus === 'controlled' && c.kind === 'multi'), 'retrieval', 'M1,M2,M3,M4', 1, 20)
  return [...base, ...stability, ...sensitivity]
}

export function summarise(records: RunRecord[], cases: CaseDef[]): SummaryRow[] {
  const groups = new Map<string, RunRecord[]>()
  for (const record of records) {
    const key = `${record.caseId}|${record.arm}|${record.topK}`
    const list = groups.get(key) ?? []
    list.push(record)
    groups.set(key, list)
  }
  const rows: SummaryRow[] = []
  for (const [key, list] of groups) {
    const [caseId, arm, topK] = key.split('|') as [string, Arm, string]
    const def = cases.find((c) => c.id === caseId)
    const scored = list.filter((r) => r.score !== null)
    // An unparsable answer counts as zero recall, not as a run that never happened:
    // dropping it would lift the arm's average.
    const mean = (pick: (s: CaseScore) => number): number =>
      list.length === 0 ? 0 : round4(list.reduce((sum, r) => sum + (r.score ? pick(r.score) : 0), 0) / list.length)
    const usage = list.reduce((sum, r) => sum + (r.attempt.usage?.prompt_tokens ?? 0), 0)
    rows.push({
      caseId,
      corpus: def?.corpus ?? 'controlled',
      kind: def?.kind ?? 'multi',
      arm,
      topK: Number.parseInt(topK, 10),
      runs: list.length,
      recall: mean((s) => s.recall),
      precision: mean((s) => s.precision),
      fileRecall: mean((s) => s.fileRecall),
      evidenceComplete: mean((s) => s.evidenceComplete),
      citationValidRate: means(list),
      estContextTokens: Math.max(...list.map((r) => r.attempt.estContextTokens)),
      promptTokens: list.length === 0 ? 0 : Math.round(usage / list.length),
      latencyMs: Math.round(list.reduce((sum, r) => sum + r.attempt.latencyMs, 0) / list.length),
      truncated: list.filter((r) => r.attempt.finishReason === 'length').length,
      unparsed: list.length - scored.length,
    })
  }
  rows.sort((a, b) => (a.caseId < b.caseId ? -1 : a.caseId > b.caseId ? 1 : a.arm < b.arm ? -1 : 1))
  return rows
}

function means(list: RunRecord[]): number {
  if (list.length === 0) return 0
  return round4(list.reduce((sum, r) => sum + (r.score?.citationValidRate ?? 0), 0) / list.length)
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  // Generic mode is a separate entry: it reads an arbitrary tree, writes its own
  // artefacts and never touches the frozen corpora, the answer key or results/.
  // `--repo=…` must dispatch here too; the benchmark parser rejects it, and it must
  // not be able to fall through to 28 paid requests.
  if (isRepoMode(argv)) {
    const { runRepoCli } = await import('./compare.ts')
    await runRepoCli(argv)
    return
  }
  const options = parseArgs(argv)
  const casesRaw = JSON.parse(readFileSync('fixtures/cases.json', 'utf8')) as { cases: CaseDef[] }
  const cases = casesRaw.cases

  const corpora = new Map<string, Source[]>()
  const load = (id: 'controlled' | 'hono'): Source[] => {
    const cached = corpora.get(id)
    if (cached) return cached
    const sources = loadCorpus(id)
    corpora.set(id, sources)
    return sources
  }

  for (const id of ['controlled', 'hono'] as const) {
    const selected = cases.filter((c) => c.corpus === id && (options.caseIds === 'all' || options.caseIds.split(',').includes(c.id)))
    if (selected.length === 0) continue
    const sources = load(id)
    const errors = verifyGold(sources, selected)
    if (errors.length > 0) {
      console.error(`gold verification failed for ${id}:\n  ${errors.join('\n  ')}`)
      process.exit(1)
    }
  }

  let specs = options.defaultPlan && options.caseIds === 'all'
    ? defaultSpecs(cases)
    : plan(cases, options.arms, options.caseIds, options.repeat, options.topK)
  if (options.repeatIndex > 0) specs = specs.filter((s) => s.repeat === options.repeatIndex)

  const outDir = options.out.endsWith('/') ? options.out : `${options.out}/`
  mkdirSync(outDir, { recursive: true })

  const controlledSources = corpora.get('controlled')
  const honoSources = corpora.get('hono')

  const manifest: Manifest = {
    generatedAt: new Date().toISOString(),
    model: MODEL,
    endpoint: ENDPOINT,
    reasoningEffort: REASONING_EFFORT,
    maxTokens: MAX_TOKENS,
    controlled: {
      ...corpusStats(controlledSources ?? load('controlled')),
      generator: 'fixtures/generate-controlled.ts',
    },
    hono: {
      repo: 'honojs/hono',
      commit: 'aa9467bcdbb4fc82e2b94c12d6d7cf2692c432d6',
      ...(() => {
        const stats = corpusStats(honoSources ?? load('hono'))
        return { files: stats.files, chars: stats.chars, estTokens: stats.estTokens }
      })(),
    },
    retrieval: {
      implementation: 'BM25 implemented in src/retrieve.ts',
      chunkTokens: 800,
      overlapTokens: 100,
      ...retrievalBudgets(specs, options.topK),
      tokenizer: 'lowercase, camelCase/snake_case split, stopwords removed, 1-char terms dropped',
      bm25: { k1: 1.2, b: 0.75 },
      chunks: buildIndex(controlledSources ?? load('controlled')).chunks.length,
    },
    cases,
    gold: {},
    plan: specs,
  }
  for (const def of cases) {
    try {
      manifest.gold[def.id] = resolveCase(def.corpus === 'controlled' ? (controlledSources ?? load('controlled')) : (honoSources ?? load('hono')), def)
    } catch {
      // hono gold is resolved lazily; a case used in this run has already passed verification
    }
  }

  const records: RunRecord[] = []
  if (options.append) {
    try {
      const previous = JSON.parse(readFileSync(join(outDir, 'results.json'), 'utf8')) as Results
      const keep = previous.records.filter(
        (r) => !specs.some((s) => s.caseId === r.caseId && s.arm === r.arm && s.repeat === r.repeat && s.topK === r.topK),
      )
      records.push(...keep)
    } catch {
      // nothing to append to
    }
  }

  const save = (): void => {
    const results: Results = {
      manifestGeneratedAt: manifest.generatedAt,
      records,
      summary: summarise(records, cases),
    }
    writeFileSync(join(outDir, 'results.json'), `${JSON.stringify(results, null, 2)}\n`)
    writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  }

  const runOne = async (spec: RunSpec): Promise<RunRecord> => {
    const def = cases.find((c) => c.id === spec.caseId)
    if (!def) throw new Error(`unknown case ${spec.caseId}`)
    const sources = def.corpus === 'controlled' ? (controlledSources ?? load('controlled')) : (honoSources ?? load('hono'))
    const gold = resolveCase(sources, def)

    let context: string
    let retrieved: Span[] | null = null
    if (spec.arm === 'full') {
      context = serialize(sources)
    } else {
      const hits = retrieveFromIndex(buildIndex(sources), def.question, spec.topK)
      retrieved = hits.map((h) => ({ path: h.path, startLine: h.startLine, endLine: h.endLine }))
      context = serialize(sources, retrieved)
    }

    const startedAt = new Date().toISOString()
    const attempt = await ask(messages(context, def.question))
    if (retrieved) {
      attempt.retrieved = retrieved
      attempt.estContextTokens = retrievedTokens(sources, retrieved) + estTokens(def.question)
    }

    const parsed: Answer | null = attempt.ok ? parseAnswer(attempt.content) : null
    const repaired = parsed !== null && !isStrictJson(attempt.content)
    const parseError = attempt.ok && !parsed ? 'answer is not a JSON object with affected/citations' : null
    const caseScore = parsed ? score(sources, gold, parsed, def.requiredPaths) : null

    const record: RunRecord = {
      caseId: spec.caseId,
      corpus: def.corpus,
      arm: spec.arm,
      repeat: spec.repeat,
      topK: spec.topK,
      startedAt,
      attempt,
      parsed,
      parseError,
      repaired,
      score: caseScore,
    }

    const label = `${def.id} ${spec.arm} r${spec.repeat} k${spec.topK}`
    if (!attempt.ok) {
      console.log(`${label}: FAILED ${attempt.error}`)
    } else {
      console.log(
        `${label}: recall ${caseScore ? caseScore.recall.toFixed(2) : 'n/a'} precision ${caseScore ? caseScore.precision.toFixed(2) : 'n/a'} ` +
          `prompt_tokens ${attempt.usage?.prompt_tokens ?? '?'} latency ${attempt.latencyMs}ms finish ${attempt.finishReason}${repaired ? ' repaired' : ''}`,
      )
    }
    return record
  }

  let cursor = 0
  const worker = async (): Promise<void> => {
    while (cursor < specs.length) {
      const spec = specs[cursor++] as RunSpec
      records.push(await runOne(spec))
      save()
    }
  }
  await Promise.all(Array.from({ length: Math.min(options.concurrency, specs.length) }, () => worker()))

  console.log(`\n${records.length} runs written to ${outDir}results.json`)
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error((error as Error).message)
    process.exit(1)
  })
}
