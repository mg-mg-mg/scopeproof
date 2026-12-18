/**
 * `bun run bench --repo <path-or-url>`: the same two-arm comparison on a tree we
 * have never seen, with no stored answer key.
 *
 * The published benchmark scores both arms against ground truth that was written
 * before the first request. An arbitrary repository has no such key, so this mode
 * reports what can still be checked mechanically:
 *
 *   1. citation validity — every quote is looked up in the actual file at the
 *      cited line, exactly as in the published runs;
 *   2. coverage of the full-context arm — which separately verified `file:line`
 *      locations in the full arm's answer never appeared in the retrieval arm's
 *      context at all. Without a key this is not ground truth: it is the model's
 *      own full-context answer used as a reference, and it is labelled that way.
 *   3. cost — measured prompt tokens, wall time and the ratio between them.
 *
 * If the reader does have a key, `--gold <file>` scores both arms against it with
 * the same scoring code as the published benchmark.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { estTokens, serialize, corpusStats } from './corpus.ts'
import { DEFAULT_TOP_K, buildIndex, retrieveFromIndex, retrievedTokens } from './retrieve.ts'
import { checkCitation, resolveGold, score } from './score.ts'
import type { Answer, Arm, CaseScore, GoldItem, Span } from './types.ts'
import { DEFAULT_EXTS, DEFAULT_MAX_CHARS, DEFAULT_MAX_FILES, loadRepo, repoSlug } from './repo.ts'
import type { RepoInfo } from './repo.ts'
import { ask, isStrictJson, messages } from './run.ts'
import { parseAnswer, round4 } from './score.ts'

const ENDPOINT = 'https://api.subq.ai/v1/chat/completions'
const MODEL = 'subq-savant-1.4'
const REASONING_EFFORT = 'low'
const MAX_TOKENS = 16000
const TEMPERATURE = 1
const CHUNK_TOKENS = 800
const OVERLAP_TOKENS = 100

export interface InvalidCitation {
  path: string
  line: number
  quote: string
  reason: string
}

export interface ArmReport {
  arm: Arm
  ok: boolean
  error: string | null
  contextChars: number
  estContextTokens: number
  promptTokens: number
  completionTokens: number
  latencyMs: number
  finishReason: string | null
  truncated: boolean
  answer: string
  /** The answer JSON was cut off and closed at its last complete item. */
  repaired: boolean
  parsed: boolean
  /** The parsed answer, kept so coverage can be recomputed from the stored record. */
  parsedAnswer: Answer | null
  /** Distinct `file:line` items the model named, in both fields. */
  items: number
  quotesValid: number
  quotesInvalid: number
  invalidCitations: InvalidCitation[]
  /** Set only when --gold was supplied. */
  score: CaseScore | null
  /** Raw response text, stored so any quote can be re-checked without a new call. */
  raw: string
}

export interface Unseen {
  path: string
  line: number
  quote: string
  why: string
}

export interface Coverage {
  /** Verified locations in the full-context answer, used as the reference set. */
  total: number
  covered: number
  ratio: number
  unseen: Unseen[]
}

export interface RepoComparison {
  generatedAt: string
  endpoint: string
  model: string
  settings: {
    reasoningEffort: string
    maxTokens: number
    temperature: number
    topK: number
    chunkTokens: number
    overlapTokens: number
  }
  repo: RepoInfo
  question: string
  corpus: { files: number; chars: number; estTokens: number; sha256: string; chunks: number }
  retrieval: { spans: Span[]; contextTokens: number }
  arms: ArmReport[]
  coverage: Coverage | null
  /** Locations both arms named, and locations only one arm named. */
  agreement: { both: number; retrievalOnly: number; fullOnly: number } | null
  cost: { fullTokens: number; retrievalTokens: number; ratio: number | null }
  gold: { file: string; anchors: number } | null
  warnings: string[]
}

/** Does a retrieved span contain this line, within the same ±2 tolerance scoring uses? */
export function spanCovers(spans: Span[], path: string, line: number, tolerance = 2): boolean {
  return spans.some((span) => span.path === path && line >= span.startLine - tolerance && line <= span.endLine + tolerance)
}

function dedupeItems(items: { path: string; line: number; quote: string; why: string }[]): { path: string; line: number; quote: string; why: string }[] {
  const seen = new Set<string>()
  const out: { path: string; line: number; quote: string; why: string }[] = []
  for (const item of items) {
    const key = `${item.path}:${item.line}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

/** Verified named locations of one arm, in both `affected` and `citations`. */
function verifiedItems(sources: Parameters<typeof checkCitation>[0], answer: Answer | null): { path: string; line: number; quote: string; why: string }[] {
  if (!answer) return []
  return dedupeItems([...answer.affected, ...answer.citations]).filter((item) => checkCitation(sources, item).valid)
}

export function coverageOf(fullAnswer: Answer | null, spans: Span[], sources: Parameters<typeof checkCitation>[0]): Coverage {
  const items = verifiedItems(sources, fullAnswer)
  const unseen: Unseen[] = []
  let covered = 0
  for (const item of items) {
    if (spanCovers(spans, item.path, item.line)) covered++
    else unseen.push({ path: item.path, line: item.line, quote: item.quote, why: item.why })
  }
  return { total: items.length, covered, ratio: items.length === 0 ? 0 : round4(covered / items.length), unseen }
}

export function agreementOf(fullAnswer: Answer | null, retrievalAnswer: Answer | null, sources: Parameters<typeof checkCitation>[0]): { both: number; retrievalOnly: number; fullOnly: number } {
  const full = verifiedItems(sources, fullAnswer)
  const retrieval = verifiedItems(sources, retrievalAnswer)
  const key = (p: string, l: number): string => `${p}:${l}`
  const fullKeys = new Set(full.map((i) => key(i.path, i.line)))
  const retrievalKeys = new Set(retrieval.map((i) => key(i.path, i.line)))
  const near = (set: Set<string>, path: string, line: number): boolean => {
    for (let d = -2; d <= 2; d++) if (set.has(key(path, line + d))) return true
    return false
  }
  const both = retrieval.filter((i) => near(fullKeys, i.path, i.line)).length
  const retrievalOnly = retrieval.length - both
  const fullOnly = full.filter((i) => !near(retrievalKeys, i.path, i.line)).length
  return { both, retrievalOnly, fullOnly }
}

export interface RepoOptions {
  repo: string
  question: string
  ref: string | null
  arms: Arm[]
  topK: number
  out: string | null
  goldFile: string | null
  dryRun: boolean
  exts: string[]
  maxFiles: number
  maxChars: number
  refresh: boolean
}

const USAGE = `Usage:
  bun run bench --repo <path-or-url> --question "<question>" [options]

  --repo <path|url>   local checkout or git URL (https, ssh, git@)
  --question <text>   one question about the tree (required)
  --ref <ref>         commit/branch/tag for a remote URL
  --arm both|full|retrieval   default both
  --top-k <n>         BM25 top-k for the retrieval arm (default ${DEFAULT_TOP_K})
  --out <dir>         artefact directory (default out/<repo>-<commit>)
  --gold <file>       optional answer key: [{"path","contains","role"}]
  --ext ts,tsx,js     file extensions to read (default ${DEFAULT_EXTS.join(',')})
  --max-files <n>     cap on files read (default ${DEFAULT_MAX_FILES})
  --max-chars <n>     cap on characters read (default ${DEFAULT_MAX_CHARS})
  --dry-run           load and index the tree, print the plan, no model call
  --refresh           re-clone a cached remote repository`

export function parseRepoArgs(argv: string[]): RepoOptions {
  const values = new Map<string, string>()
  const flags = new Set<string>()
  const allowed = new Set([
    'repo', 'question', 'ref', 'arm', 'top-k', 'out', 'gold', 'ext', 'max-files', 'max-chars',
  ])
  const booleanFlags = new Set(['dry-run', 'refresh'])
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] as string
    if (!token.startsWith('--')) throw new Error(`unexpected argument: ${token}\n\n${USAGE}`)
    const key = token.slice(2)
    if (booleanFlags.has(key)) {
      flags.add(key)
      continue
    }
    if (!allowed.has(key)) throw new Error(`unknown option --${key}\n\n${USAGE}`)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) throw new Error(`--${key} needs a value\n\n${USAGE}`)
    values.set(key, next)
    i++
  }
  const repo = values.get('repo')
  if (!repo) throw new Error(`--repo is required\n\n${USAGE}`)
  const question = values.get('question')?.trim()
  if (!question) throw new Error(`--question is required (one question about this tree)\n\n${USAGE}`)
  const armValue = values.get('arm') ?? 'both'
  if (!['both', 'full', 'retrieval'].includes(armValue)) throw new Error('--arm must be both, full or retrieval')
  const topK = Number.parseInt(values.get('top-k') ?? String(DEFAULT_TOP_K), 10)
  if (!Number.isInteger(topK) || topK < 1) throw new Error('--top-k must be a positive integer')
  if (armValue === 'full' && values.has('top-k')) throw new Error('--top-k only applies to --arm retrieval')
  const maxFiles = Number.parseInt(values.get('max-files') ?? String(DEFAULT_MAX_FILES), 10)
  if (!Number.isInteger(maxFiles) || maxFiles < 1) throw new Error('--max-files must be a positive integer')
  const maxChars = Number.parseInt(values.get('max-chars') ?? String(DEFAULT_MAX_CHARS), 10)
  if (!Number.isInteger(maxChars) || maxChars < 1) throw new Error('--max-chars must be a positive integer')
  const exts = (values.get('ext') ?? DEFAULT_EXTS.join(',')).split(',').map((e) => e.trim()).filter((e) => e !== '')
  if (exts.length === 0) throw new Error('--ext needs at least one extension')
  return {
    repo,
    question,
    ref: values.get('ref') ?? null,
    arms: armValue === 'both' ? ['retrieval', 'full'] : [armValue as Arm],
    topK,
    out: values.get('out') ?? null,
    goldFile: values.get('gold') ?? null,
    dryRun: flags.has('dry-run'),
    exts,
    maxFiles,
    maxChars,
    refresh: flags.has('refresh'),
  }
}

interface GoldFile {
  gold: GoldItem[]
  requiredPaths?: string[]
}

export function readGold(file: string): GoldFile {
  const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown
  const record = Array.isArray(raw) ? { gold: raw } : (raw as Record<string, unknown>)
  const gold = record['gold']
  if (!Array.isArray(gold)) throw new Error(`--gold ${file} must be [{"path","contains","role"}] or {"gold":[...]}`)
  const items: GoldItem[] = gold.map((entry, i) => {
    const item = entry as Record<string, unknown>
    if (typeof item['path'] !== 'string' || typeof item['contains'] !== 'string') {
      throw new Error(`--gold ${file}: entry ${i} needs string "path" and "contains"`)
    }
    return { path: item['path'], contains: item['contains'], role: typeof item['role'] === 'string' ? item['role'] : '' }
  })
  const required = record['requiredPaths']
  return {
    gold: items,
    ...(Array.isArray(required) ? { requiredPaths: required.filter((p): p is string => typeof p === 'string') } : {}),
  }
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`
}

function armLine(report: ArmReport): string {
  const tokens = report.promptTokens === 0 ? 'tokens n/a' : `${report.promptTokens.toLocaleString('en-US')} prompt tokens`
  const quotePart = report.parsed ? `${report.quotesValid}/${report.quotesValid + report.quotesInvalid} quotes valid` : 'no parsable answer'
  return `${report.arm.padEnd(9)} ${tokens} · ${(report.latencyMs / 1000).toFixed(1)} s · ${report.items} locations · ${quotePart}${report.truncated ? ' · TRUNCATED' : ''}`
}

export function renderSummary(comparison: RepoComparison): string {
  const { repo, coverage, agreement, cost, arms } = comparison
  const head = repo.head ? repo.head.slice(0, 12) : 'no commit'
  const lines: string[] = [
    `# ScopeProof — ${repo.origin ?? repo.path}`,
    '',
    `- tree: ${repo.files} files · ${repo.chars.toLocaleString('en-US')} chars · read from ${repo.source === 'clone' ? 'a fresh clone' : 'a local tree'}`,
    `- commit: ${head}${repo.dirty ? ' (dirty tree)' : ''}`,
    `- question: ${comparison.question}`,
    `- retrieval: BM25, ${comparison.settings.chunkTokens}-token chunks, top-${comparison.settings.topK} — ${comparison.retrieval.spans.length} span(s), ${comparison.retrieval.contextTokens.toLocaleString('en-US')} estimated context tokens`,
    '',
    '## Measured',
    '',
    ...(arms.length > 0
      ? arms.map((arm) => `- ${armLine(arm)}`)
      : [
          `- not run yet (dry run): full context ${comparison.corpus.chars.toLocaleString('en-US')} chars ≈ ${comparison.cost.fullTokens.toLocaleString('en-US')} estimated prompt tokens`,
          `- not run yet (dry run): retrieval ≈ ${comparison.cost.retrievalTokens.toLocaleString('en-US')} estimated prompt tokens`,
        ]),
    '',
  ]
  if (coverage) {
    lines.push(
      '## What the retrieval arm never saw',
      '',
      `Reference: the ${coverage.total} locations the full-context answer cited **and whose quotes verify in the source**.`,
      `The retrieval context contained ${coverage.covered} of them (${pct(coverage.ratio)}).`,
      '',
    )
    if (coverage.unseen.length > 0) {
      lines.push('| location | why it matters |', '|---|---|')
      for (const item of coverage.unseen.slice(0, 40)) {
        lines.push(`| \`${item.path}:${item.line}\` | ${item.why.replace(/\|/g, '\\|').slice(0, 160)} |`)
      }
      if (coverage.unseen.length > 40) lines.push('', `…and ${coverage.unseen.length - 40} more in results.json.`)
      lines.push('')
    } else {
      lines.push('Every location the full-context answer cited was present in the retrieval context.', '')
    }
    lines.push(
      'This is not ground truth. It is the full-context arm\'s own answer, citation-checked, used as the',
      'reference set; a location the full arm missed is invisible here. Use `--gold` for a real key.',
      '',
    )
  }
  if (agreement) {
    lines.push(
      '## Agreement between the arms',
      '',
      `- named by both arms: ${agreement.both}`,
      `- named only by retrieval: ${agreement.retrievalOnly}`,
      `- named only by full context: ${agreement.fullOnly}`,
      '',
    )
  }
  if (cost.ratio !== null) {
    lines.push('## Cost', '', `- full-context arm used ${cost.ratio.toFixed(1)}× the retrieval arm's input tokens`, '')
  }
  const scored = arms.filter((arm) => arm.score)
  if (scored.length > 0 && comparison.gold) {
    lines.push('## Against the supplied answer key', '')
    for (const arm of scored) {
      const s = arm.score as CaseScore
      lines.push(`- ${arm.arm}: recall ${pct(s.recall)} · precision ${pct(s.precision)} · ${s.matchedGold}/${s.goldCount} anchors`)
    }
    lines.push('')
  }
  if (comparison.warnings.length > 0) {
    lines.push('## Warnings', '', ...comparison.warnings.map((w) => `- ${w}`), '')
  }
  return lines.join('\n')
}

async function runOneArm(options: RepoOptions, arm: Arm, sources: Parameters<typeof serialize>[0], context: string, spans: Span[] | null, gold: GoldItem[] | null, requiredPaths: string[]): Promise<ArmReport> {
  const attempt = await ask(messages(context, options.question))
  const parsedAnswer: Answer | null = attempt.ok ? parseAnswer(attempt.content) : null
  const items = parsedAnswer ? dedupeItems([...parsedAnswer.affected, ...parsedAnswer.citations]) : []
  const invalid: InvalidCitation[] = []
  let valid = 0
  for (const item of items) {
    const check = checkCitation(sources, item)
    if (check.valid) valid++
    else invalid.push({ path: item.path, line: item.line, quote: item.quote, reason: check.reason })
  }
  let caseScore: CaseScore | null = null
  if (gold !== null && parsedAnswer !== null) {
    const resolved = gold.map((item) => resolveGold(sources, item))
    caseScore = score(sources, resolved, parsedAnswer, requiredPaths)
  }
  if (spans !== null) attempt.retrieved = spans
  return {
    arm,
    ok: attempt.ok,
    error: attempt.error,
    contextChars: attempt.contextChars,
    estContextTokens: spans === null ? estTokens(context) : retrievedTokens(sources, spans) + estTokens(options.question),
    promptTokens: attempt.usage?.prompt_tokens ?? 0,
    completionTokens: attempt.usage?.completion_tokens ?? 0,
    latencyMs: attempt.latencyMs,
    finishReason: attempt.finishReason,
    truncated: attempt.finishReason === 'length',
    answer: parsedAnswer?.answer ?? '',
    repaired: attempt.ok && parsedAnswer !== null && !isStrictJson(attempt.content),
    parsed: parsedAnswer !== null,
    parsedAnswer,
    items: items.length,
    quotesValid: valid,
    quotesInvalid: invalid.length,
    invalidCitations: invalid,
    score: caseScore,
    raw: attempt.content,
  }
}

export async function compareRepo(options: RepoOptions): Promise<RepoComparison> {
  const loaded = loadRepo(options.repo, {
    exts: options.exts,
    maxFiles: options.maxFiles,
    maxChars: options.maxChars,
    ref: options.ref,
    refresh: options.refresh,
  })
  const { sources, info, warnings } = loaded
  const allWarnings = [...warnings]

  const index = buildIndex(sources)
  const hits = retrieveFromIndex(index, options.question, options.topK)
  const spans: Span[] = hits.map((h) => ({ path: h.path, startLine: h.startLine, endLine: h.endLine }))
  if (spans.length === 0) allWarnings.push('the retriever matched no chunk for this question; the retrieval arm received an empty context')
  const retrievalContext = spans.length === 0 ? '' : serialize(sources, spans)
  const retrievalTokens = retrievedTokens(sources, spans) + estTokens(options.question)
  const stats = corpusStats(sources)

  let gold: GoldItem[] | null = null
  let requiredPaths: string[] = []
  if (options.goldFile) {
    const file = readGold(options.goldFile)
    gold = file.gold
    requiredPaths = file.requiredPaths ?? []
    // Resolve now: a bad anchor must fail before any request is sent.
    for (const item of gold) resolveGold(sources, item)
  }

  if (options.dryRun) {
    const outDir = options.out ?? join('out', repoSlug(info))
    const fullEst = estTokens(serialize(sources))
    if (fullEst > 800_000) {
      allWarnings.push(`the full-context arm would send about ${fullEst.toLocaleString("en-US")} estimated prompt tokens; that may exceed the model's context window — lower it with --max-chars`)
    }
    const comparison: RepoComparison = {
      generatedAt: new Date().toISOString(),
      endpoint: ENDPOINT,
      model: MODEL,
      settings: {
        reasoningEffort: REASONING_EFFORT,
        maxTokens: MAX_TOKENS,
        temperature: TEMPERATURE,
        topK: options.topK,
        chunkTokens: CHUNK_TOKENS,
        overlapTokens: OVERLAP_TOKENS,
      },
      repo: info,
      question: options.question,
      corpus: { files: stats.files, chars: stats.chars, estTokens: stats.estTokens, sha256: stats.sha256, chunks: index.chunks.length },
      retrieval: { spans, contextTokens: retrievalTokens },
      arms: [],
      coverage: null,
      agreement: null,
      cost: { fullTokens: fullEst, retrievalTokens, ratio: fullEst > 0 && retrievalTokens > 0 ? round4(fullEst / retrievalTokens) : null },
      gold: null,
      warnings: allWarnings,
    }
    console.log(`dry run — no model call, nothing written (${outDir} would hold the artefacts)`)
    console.log(renderSummary(comparison))
    console.log(`\nRun it for real:\n  bun run bench --repo ${JSON.stringify(options.repo)} --question ${JSON.stringify(options.question)}${options.ref ? ` --ref ${options.ref}` : ''}`)
    return comparison
  }

  const arms: ArmReport[] = []
  for (const arm of options.arms) {
    const context = arm === 'full' ? serialize(sources) : retrievalContext
    arms.push(await runOneArm(options, arm, sources, context, arm === 'retrieval' ? spans : null, gold, requiredPaths))
  }

  const fullReport = arms.find((a) => a.arm === 'full') ?? null
  const retrievalReport = arms.find((a) => a.arm === 'retrieval') ?? null
  const coverage = fullReport?.parsedAnswer ? coverageOf(fullReport.parsedAnswer, spans, sources) : null
  const agreement = fullReport?.parsedAnswer && retrievalReport?.parsedAnswer
    ? agreementOf(fullReport.parsedAnswer, retrievalReport.parsedAnswer, sources)
    : null

  const fullTokens = fullReport?.promptTokens ?? 0
  const retTokens = retrievalReport?.promptTokens ?? 0
  const comparison: RepoComparison = {
    generatedAt: new Date().toISOString(),
    endpoint: ENDPOINT,
    model: MODEL,
    settings: {
      reasoningEffort: REASONING_EFFORT,
      maxTokens: MAX_TOKENS,
      temperature: TEMPERATURE,
      topK: options.topK,
      chunkTokens: CHUNK_TOKENS,
      overlapTokens: OVERLAP_TOKENS,
    },
    repo: info,
    question: options.question,
    corpus: { files: stats.files, chars: stats.chars, estTokens: stats.estTokens, sha256: stats.sha256, chunks: index.chunks.length },
    retrieval: { spans, contextTokens: retrievalTokens },
    arms,
    coverage,
    agreement,
    cost: { fullTokens, retrievalTokens: retTokens, ratio: fullTokens > 0 && retTokens > 0 ? round4(fullTokens / retTokens) : null },
    gold: options.goldFile ? { file: options.goldFile, anchors: (gold ?? []).length } : null,
    warnings: allWarnings,
  }

  const outDir = options.out ?? join('out', repoSlug(info))
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, 'results.json'), `${JSON.stringify(comparison, null, 2)}\n`)
  writeFileSync(join(outDir, 'summary.md'), `${renderSummary(comparison)}\n`)
  console.log(`\n${renderSummary(comparison)}`)
  console.log(`\nwritten to ${outDir}/results.json and ${outDir}/summary.md`)
  return comparison
}

export async function runRepoCli(argv: string[]): Promise<void> {
  const options = parseRepoArgs(argv)
  await compareRepo(options)
}
