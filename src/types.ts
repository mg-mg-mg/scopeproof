/**
 * Shared types for ScopeProof.
 *
 * A *corpus* is a frozen set of source files. An *arm* is one way of giving that
 * corpus to the model: `retrieval` (BM25 top-k chunks) or `full` (every file in a
 * single request). Everything else in this repo measures the difference.
 */

export type Arm = 'full' | 'retrieval'

export type CorpusId = 'controlled' | 'hono'

export interface Source {
  /** POSIX path relative to the corpus root. */
  path: string
  bytes: number
  sha256: string
  /** Original text, CRLF/CR normalised to LF. */
  text: string
  /** Split on LF; the single trailing empty element from a final newline is dropped. */
  lines: string[]
}

/** A contiguous, 1-based inclusive line range inside one file. */
export interface Span {
  path: string
  startLine: number
  endLine: number
}

export interface Hit extends Span {
  rank: number
  score: number
}

export type Role = 'system' | 'user'

export interface Message {
  role: Role
  content: string
}

/** One item a model put in its answer: a file, a 1-based line, and a verbatim quote. */
export interface AnswerItem {
  path: string
  line: number
  quote: string
  why: string
}

export interface Answer {
  answer: string
  affected: AnswerItem[]
  citations: AnswerItem[]
}

/** A ground-truth call site. `contains` is resolved to a line at load time. */
export interface GoldItem {
  path: string
  contains: string
  role: string
}

export interface CaseDef {
  id: string
  corpus: CorpusId
  kind: 'direct' | 'multi' | 'repo'
  question: string
  /** Every entry counts toward recall/precision. */
  gold: GoldItem[]
  /** Paths that must be cited somewhere before the chain counts as complete. */
  requiredPaths: string[]
  note?: string
}

export interface Usage {
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  completion_tokens_details?: { reasoning_tokens?: number }
}

export interface Attempt {
  ok: boolean
  /** Raw assistant message content, unmodified. */
  content: string
  error: string | null
  usage: Usage | null
  latencyMs: number
  finishReason: string | null
  httpStatus: number
  /** Estimated tokens of the context we sent (chars / 3.6). */
  estContextTokens: number
  /** Characters of the context that was actually placed in the request. */
  contextChars: number
  /** Retrieval only: the spans that were placed. */
  retrieved: Span[] | null
}

export interface GoldResolution {
  path: string
  line: number
  role: string
}

export interface CaseScore {
  recall: number
  precision: number
  fileRecall: number
  evidenceComplete: number
  citationValidRate: number
  goldCount: number
  matchedGold: number
  answeredCount: number
  matchedAnswered: number
  citationsCount: number
  citationsValid: number
  missing: GoldResolution[]
  invalidCitations: { path: string; line: number; quote: string; reason: string }[]
}

export interface RunRecord {
  caseId: string
  corpus: CorpusId
  arm: Arm
  repeat: number
  topK: number
  startedAt: string
  attempt: Attempt
  parsed: Answer | null
  parseError: string | null
  /** The answer JSON was incomplete and was closed by repairJson. */
  repaired: boolean
  score: CaseScore | null
}

export interface Manifest {
  generatedAt: string
  model: string
  endpoint: string
  reasoningEffort: string
  maxTokens: number
  controlled: {
    files: number
    chars: number
    estTokens: number
    sha256: string
    generator: string
  }
  hono: {
    repo: string
    commit: string
    files: number
    chars: number
    estTokens: number
  }
  retrieval: {
    implementation: string
    chunkTokens: number
    overlapTokens: number
    /** The primary retrieval budget. */
    topK: number
    /** Set when some requests used a larger budget for the sensitivity check. */
    sensitivityTopK?: number
    tokenizer: string
    bm25: { k1: number; b: number }
    chunks: number
  }
  cases: CaseDef[]
  gold: Record<string, GoldResolution[]>
  plan: { caseId: string; arm: Arm; repeat: number; topK: number }[]
  /** Set when scores were recomputed from stored responses after a key or rule fix. */
  rescoredAt?: string
}

export interface Results {
  manifestGeneratedAt: string
  records: RunRecord[]
  summary: SummaryRow[]
}

export interface SummaryRow {
  caseId: string
  corpus: CorpusId
  kind: CaseDef['kind']
  arm: Arm
  topK: number
  runs: number
  recall: number
  precision: number
  fileRecall: number
  evidenceComplete: number
  citationValidRate: number
  estContextTokens: number
  promptTokens: number
  latencyMs: number
  truncated: number
  /** Runs whose answer could not be parsed; each counts as zero recall in the means. */
  unparsed: number
}
