/**
 * Corpus loading and serialisation.
 *
 * A corpus is frozen twice: the controlled fixture is pinned by a sha256 lock file
 * written by its generator, and the real repository is pinned by a commit hash.
 * If either pin does not match, the run stops instead of quietly measuring a
 * different tree.
 */

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import type { CorpusId, Source } from './types.ts'

// 2026-12-26: 테스트가 저장소 루트에서 실행돼도 같은 파일을 찾도록 이 파일 위치 기준 절대 경로로 푼다.
const PROJECT_ROOT = resolve(import.meta.dir, '..')
export const CONTROLLED_DIR = join(PROJECT_ROOT, 'fixtures/controlled')
export const CONTROLLED_LOCK = join(PROJECT_ROOT, 'fixtures/controlled.lock.json')
export const HONO_REPO = 'honojs/hono'
export const HONO_COMMIT = 'aa9467bcdbb4fc82e2b94c12d6d7cf2692c432d6'
export const HONO_FILE_COUNT = 385
export const HONO_DIR = process.env.HONO_DIR ?? '.cache/hono'

const MAX_BYTES = 400_000
const MAX_CHARS = 600_000

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Estimated tokens from UTF-16 code units. The real number always comes from API usage. */
export function estTokens(text: string): number {
  return Math.round(text.length / 3.6)
}

export function normaliseText(raw: string): string {
  return raw.replace(/\r\n?/g, '\n')
}

export function splitLines(text: string): string[] {
  const lines = text.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

function toSource(root: string, absPath: string): Source | null {
  const raw = readFileSync(absPath)
  if (raw.byteLength >= MAX_BYTES) return null
  const text = normaliseText(raw.toString('utf8'))
  if (text.length > MAX_CHARS) return null
  const path = relative(root, absPath).split(sep).join('/')
  return { path, bytes: raw.byteLength, sha256: sha256(text), text, lines: splitLines(text) }
}

function walk(root: string, dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) walk(root, abs, out)
    else if (entry.isFile() && /\.(ts|md)$/.test(entry.name) && statSync(abs).size < MAX_BYTES) {
      out.push(abs)
    }
  }
}

interface Lock {
  count: number
  sha256: string
  files: Record<string, string>
}

export function loadControlled(dir = CONTROLLED_DIR): Source[] {
  const absPaths: string[] = []
  walk(dir, dir, absPaths)
  absPaths.sort()
  const sources: Source[] = []
  for (const abs of absPaths) {
    const source = toSource(dir, abs)
    if (source) sources.push(source)
  }
  sources.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))

  const lockRaw = readFileSync(CONTROLLED_LOCK, 'utf8')
  const lock = JSON.parse(lockRaw) as Lock
  const problems: string[] = []
  if (lock.count !== sources.length) {
    problems.push(`file count ${sources.length} != locked ${lock.count}`)
  }
  for (const source of sources) {
    const expected = lock.files[source.path]
    if (!expected) problems.push(`not locked: ${source.path}`)
    else if (expected !== source.sha256) problems.push(`changed: ${source.path}`)
  }
  const lockedExtra = Object.keys(lock.files).filter((p) => !sources.some((s) => s.path === p))
  for (const p of lockedExtra) problems.push(`missing: ${p}`)
  if (problems.length > 0) {
    throw new Error(
      `controlled corpus does not match ${CONTROLLED_LOCK}:\n  ${problems.slice(0, 10).join('\n  ')}` +
        (problems.length > 10 ? `\n  …and ${problems.length - 10} more` : ''),
    )
  }
  return sources
}

function git(args: string[]): string {
  const proc = Bun.spawnSync(['git', '-C', HONO_DIR, ...args])
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${proc.stderr.toString().trim()}`)
  }
  return proc.stdout.toString()
}

export function loadHono(dir = HONO_DIR): Source[] {
  const head = git(['rev-parse', 'HEAD']).trim()
  if (head !== HONO_COMMIT) {
    throw new Error(
      `HONO_DIR=${dir} is at ${head}, expected ${HONO_COMMIT}. ` +
        `Run: git clone https://github.com/${HONO_REPO}.git ${dir} && git -C ${dir} checkout ${HONO_COMMIT}`,
    )
  }
  const dirty = git(['status', '--porcelain', '--', '*.ts', '*.md']).trim()
  if (dirty !== '') {
    throw new Error(`HONO_DIR=${dir} has local changes to tracked .ts/.md files:\n${dirty}`)
  }
  const listed = git(['ls-files', '-z', '--', '*.ts', '*.md'])
    .split('\0')
    .filter((p) => p !== '')
  const sources: Source[] = []
  for (const path of listed) {
    const source = toSource(dir, join(dir, path))
    if (source) sources.push(source)
  }
  sources.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  if (sources.length !== HONO_FILE_COUNT) {
    throw new Error(
      `hono corpus has ${sources.length} usable files, expected ${HONO_FILE_COUNT} at ${HONO_COMMIT}`,
    )
  }
  return sources
}

export function loadCorpus(id: CorpusId): Source[] {
  return id === 'controlled' ? loadControlled() : loadHono()
}

/**
 * Serialise whole files, or specific spans, into the exact text the model sees.
 * Line numbers are the original 1-based numbers, also for spans.
 */
export function serialize(sources: Source[], spans?: { path: string; startLine: number; endLine: number }[]): string {
  const byPath = new Map(sources.map((s) => [s.path, s]))
  const blocks: string[] = []
  const wanted = spans ?? sources.map((s) => ({ path: s.path, startLine: 1, endLine: s.lines.length }))
  for (const span of wanted) {
    const source = byPath.get(span.path)
    if (!source) continue
    const end = Math.min(span.endLine, source.lines.length)
    const body: string[] = []
    for (let n = span.startLine; n <= end; n++) body.push(`${n}: ${source.lines[n - 1] ?? ''}`)
    blocks.push(`=== FILE: ${source.path} ===\n${body.join('\n')}`)
  }
  return blocks.join('\n')
}

export function corpusStats(sources: Source[]): { files: number; chars: number; estTokens: number; sha256: string } {
  const chars = sources.reduce((sum, s) => sum + s.text.length, 0)
  const digest = createHash('sha256')
  for (const s of sources) digest.update(`${s.path}\0${s.sha256}\n`, 'utf8')
  return { files: sources.length, chars, estTokens: estTokens(sources.map((s) => s.text).join('')), sha256: digest.digest('hex') }
}
