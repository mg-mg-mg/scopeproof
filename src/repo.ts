/**
 * Generic repository loading for `bun run bench --repo <path-or-url>`.
 *
 * The two published corpora are frozen on purpose (commit pin, sha256 lock). A
 * reader who wants to try the same comparison on their own tree needs the
 * opposite: read whatever is there, record exactly what was read, and say so
 * when a size cap forces the tree to be cut. Nothing here touches the published
 * corpora, their answer keys or the 28 stored requests.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { estTokens, normaliseText, sha256, splitLines } from './corpus.ts'
import type { Source } from './types.ts'

export const DEFAULT_EXTS = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'md']
export const DEFAULT_MAX_FILES = 1200
export const DEFAULT_MAX_CHARS = 2_400_000
const MAX_FILE_BYTES = 400_000

/** Directories that never belong in a context comparison. */
const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', 'out', 'coverage', 'vendor',
  '.next', '.cache', '.venv', 'target', 'tmp', '.turbo', '.git-tmp',
])

export interface RepoInfo {
  /** The argument exactly as given. */
  target: string
  /** Absolute path that was read. */
  path: string
  /** `local` for a path on disk, `clone` for a URL fetched by this run. */
  source: 'local' | 'clone'
  /** HEAD commit when the tree is a git checkout, else null. */
  head: string | null
  /** Uncommitted changes to the files that were read. A dirty tree is not reproducible. */
  dirty: boolean
  origin: string | null
  ref: string | null
  files: number
  chars: number
  estTokens: number
  exts: string[]
  /** Files that look like source but were dropped, with the reason. */
  skipped: { tooLarge: number; overFileCap: number; overCharCap: number }
  /** Set when a cap dropped files: the comparison then covers a prefix, not the tree. */
  truncated: boolean
}

export interface LoadedRepo {
  info: RepoInfo
  sources: Source[]
  warnings: string[]
}

export function isRemote(target: string): boolean {
  return /^(https?:\/\/|git@|ssh:\/\/|git:\/\/)/.test(target) || target.endsWith('.git')
}

function git(dir: string, args: string[]): { ok: boolean; out: string; err: string } {
  const proc = Bun.spawnSync(['git', '-C', dir, ...args])
  return {
    ok: proc.exitCode === 0,
    out: proc.stdout.toString().trim(),
    err: proc.stderr.toString().trim(),
  }
}

/**
 * Fetch a repository into the cache. A shallow clone of one commit is enough:
 * the comparison reads files, never history. `--refresh` re-clones.
 */
export function cloneRepo(url: string, ref: string | null, refresh: boolean): { dir: string; cached: boolean } {
  const key = createHash('sha256').update(`${url}\0${ref ?? ''}`).digest('hex').slice(0, 16)
  const dir = join('.cache', 'repos', key)
  if (existsSync(join(dir, '.git')) && !refresh) return { dir, cached: true }
  mkdirSync(join('.cache', 'repos'), { recursive: true })
  const fresh = `${dir}.tmp-${process.pid}`
  Bun.spawnSync(['rm', '-rf', fresh])
  let proc
  if (ref === null) {
    proc = Bun.spawnSync(['git', 'clone', '--depth', '1', '--single-branch', url, fresh])
  } else {
    // `--branch` cannot take a commit sha, so fetch the exact ref and detach.
    const init = Bun.spawnSync(['git', 'init', '-q', fresh])
    if (init.exitCode !== 0) throw new Error(`git init failed: ${init.stderr.toString().trim()}`)
    const remote = Bun.spawnSync(['git', '-C', fresh, 'remote', 'add', 'origin', url])
    if (remote.exitCode !== 0) throw new Error(`git remote add failed: ${remote.stderr.toString().trim()}`)
    const fetch = Bun.spawnSync(['git', '-C', fresh, 'fetch', '--depth', '1', 'origin', ref])
    if (fetch.exitCode !== 0) throw new Error(`git fetch ${ref} failed: ${fetch.stderr.toString().trim()}`)
    proc = Bun.spawnSync(['git', '-C', fresh, 'checkout', '-q', '--detach', 'FETCH_HEAD'])
  }
  if (proc.exitCode !== 0) {
    Bun.spawnSync(['rm', '-rf', fresh])
    throw new Error(`git clone ${url} failed: ${proc.stderr.toString().trim().slice(0, 400)}`)
  }
  Bun.spawnSync(['rm', '-rf', dir])
  Bun.spawnSync(['mv', fresh, dir])
  return { dir, cached: false }
}

interface Candidate {
  abs: string
  rel: string
  bytes: number
}

function walk(root: string, dir: string, exts: Set<string>, out: Candidate[]): void {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue
    const abs = join(dir, entry.name)
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) {
      walk(root, abs, exts, out)
      continue
    }
    if (!entry.isFile()) continue
    const ext = entry.name.includes('.') ? (entry.name.split('.').pop() ?? '').toLowerCase() : ''
    if (!exts.has(ext)) continue
    let size = 0
    try {
      size = statSync(abs).size
    } catch {
      continue
    }
    out.push({ abs, rel: relative(root, abs).split(sep).join('/'), bytes: size })
  }
}

export interface LoadOptions {
  exts?: string[]
  maxFiles?: number
  maxChars?: number
  ref?: string | null
  refresh?: boolean
  /** Read a URL from the clone cache without fetching even if it is absent (tests). */
  noClone?: boolean
}

export function loadRepo(target: string, options: LoadOptions = {}): LoadedRepo {
  const exts = (options.exts ?? DEFAULT_EXTS).map((e) => e.replace(/^\./, '').toLowerCase())
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS
  const ref = options.ref ?? null
  const warnings: string[] = []

  let root: string
  let source: RepoInfo['source']
  if (isRemote(target)) {
    if (options.noClone) throw new Error(`--repo ${target} is remote and cloning is disabled for this call`)
    const cloned = cloneRepo(target, ref, options.refresh ?? false)
    root = resolve(cloned.dir)
    source = 'clone'
  } else {
    root = resolve(target)
    source = 'local'
    if (!existsSync(root)) throw new Error(`--repo path does not exist: ${target}`)
    if (!statSync(root).isDirectory()) throw new Error(`--repo path is not a directory: ${target}`)
    if (ref !== null) throw new Error('--ref only applies to a remote --repo URL')
  }

  const isGit = existsSync(join(root, '.git'))
  let head: string | null = null
  let origin: string | null = null
  let dirty = false
  if (isGit) {
    const rev = git(root, ['rev-parse', 'HEAD'])
    head = rev.ok ? rev.out : null
    const remote = git(root, ['remote', 'get-url', 'origin'])
    origin = remote.ok ? remote.out : null
    const status = git(root, ['status', '--porcelain', '--', ...exts.map((e) => `*.${e}`)])
    dirty = status.ok && status.out !== ''
    if (dirty) warnings.push('the tree has uncommitted changes to the files being read; line numbers may not match any commit')
  } else if (source === 'local') {
    warnings.push('not a git checkout: the measured tree has no commit id, so the run cannot be reproduced from a pinned ref')
  }

  const candidates: Candidate[] = []
  walk(root, root, new Set(exts), candidates)
  candidates.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))

  const skipped = { tooLarge: 0, overFileCap: 0, overCharCap: 0 }
  const sources: Source[] = []
  let chars = 0
  let seenSourceFiles = 0
  for (const candidate of candidates) {
    if (candidate.bytes >= MAX_FILE_BYTES) {
      skipped.tooLarge++
      continue
    }
    seenSourceFiles++
    if (sources.length >= maxFiles) {
      skipped.overFileCap++
      continue
    }
    if (chars + candidate.bytes > maxChars) {
      skipped.overCharCap++
      continue
    }
    const raw = readFileSync(candidate.abs)
    const text = normaliseText(raw.toString('utf8'))
    chars += text.length
    sources.push({ path: candidate.rel, bytes: raw.byteLength, sha256: sha256(text), text, lines: splitLines(text) })
  }

  if (sources.length === 0) {
    throw new Error(`no matching source files under ${root} (looked for: ${exts.map((e) => `*.${e}`).join(', ')})`)
  }
  const truncated = skipped.overFileCap + skipped.overCharCap > 0
  if (truncated) {
    warnings.push(
      `size cap reached: ${sources.length} files read, ${skipped.overFileCap} dropped by --max-files=${maxFiles}, ` +
        `${skipped.overCharCap} dropped by --max-chars=${maxChars}. Files are kept in path order, so this covers a prefix of the tree, not all of it.`,
    )
  }
  if (skipped.tooLarge > 0) warnings.push(`${skipped.tooLarge} file(s) skipped as larger than ${MAX_FILE_BYTES} bytes`)

  return {
    sources,
    warnings,
    info: {
      target,
      path: root,
      source,
      head: head !== null && head !== '' ? head : null,
      dirty,
      origin,
      ref,
      files: sources.length,
      chars,
      estTokens: estTokens(sources.map((s) => s.text).join('')),
      exts,
      skipped,
      truncated,
    },
  }
}

/** Short, stable handle for artefact names: `express-6e1e6a` or `myrepo`. */
export function repoSlug(info: RepoInfo): string {
  const base = info.origin?.split('/').pop()?.replace(/\.git$/, '') ?? info.path.split('/').pop() ?? 'repo'
  const clean = base.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 40)
  return info.head ? `${clean}-${info.head.slice(0, 7)}` : clean
}
