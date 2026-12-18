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
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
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
  /** `local` for a path on disk, `clone` for a URL fetched by this run or a cached clone. */
  source: 'local' | 'clone'
  /** For a URL: true when an existing cached clone was reused instead of fetching again. */
  cached: boolean
  /** `git` when the file list came from git, `walk` otherwise. */
  selection: 'git' | 'walk'
  /** HEAD commit when the tree is a git checkout, else null. */
  head: string | null
  /** Uncommitted changes to the files that were read. A dirty tree is not reproducible. */
  dirty: boolean
  /** Remote URL with any embedded credentials removed. */
  origin: string | null
  ref: string | null
  files: number
  /** Untracked but not ignored files that were included (git selection only). */
  untracked: number
  chars: number
  estTokens: number
  exts: string[]
  /** Files that look like source but were dropped, with the reason. */
  skipped: { tooLarge: number; overFileCap: number; overCharCap: number; symlink: number; outside: number }
  /** Set when any file was dropped: the comparison then covers a subset of the tree. */
  truncated: boolean
}

export interface LoadedRepo {
  info: RepoInfo
  sources: Source[]
  warnings: string[]
}

/** True when this directory or any parent carries a .git entry. */
export function hasGitAncestor(dir: string): boolean {
  // Start from the canonical path: a symlink to a checkout is still inside one.
  let current: string
  try {
    current = realpathSync(dir)
  } catch {
    current = resolve(dir)
  }
  for (;;) {
    if (existsSync(join(current, '.git'))) return true
    const parent = dirname(current)
    if (parent === current) return false
    current = parent
  }
}

export function isRemote(target: string): boolean {
  return /^(https?:\/\/|git@|ssh:\/\/|git:\/\/)/.test(target) || target.endsWith('.git')
}

/** Strip credentials embedded in a remote URL before it is printed or stored. */
export function redactUrl(url: string | null): string | null {
  if (url === null) return null
  return url
    .replace(/\/\/[^/@\s]+@/g, '//')
    .replace(/([?&](?:access_token|token|api_key|apikey|key|password|passwd|secret|sig|signature|credential|auth)=)[^&\s]*/gi, '$1***')
}

/** True when a URL carries credentials in its userinfo or a credential-shaped query parameter. */
export function hasEmbeddedCredentials(url: string): boolean {
  if (/\/\/[^/@\s]+@/.test(url)) return true
  return /[?&](?:access_token|token|api_key|apikey|key|password|passwd|secret|sig|signature|credential|auth)=/i.test(url)
}

function stderrOf(proc: unknown): string {
  const stream = (proc as { stderr?: { toString(): string } } | null | undefined)?.stderr
  return stream ? stream.toString().trim() : ''
}

function git(dir: string, args: string[]): { ok: boolean; out: string; err: string } {
  const proc = Bun.spawnSync(['git', '-C', dir, ...args])
  return {
    ok: proc.exitCode === 0,
    out: proc.stdout.toString().trim(),
    err: proc.stderr.toString().trim(),
  }
}

/** NUL-delimited output, untouched: `trim()` would eat a leading space in a file name. */
function gitRaw(dir: string, args: string[]): { ok: boolean; out: string; err: string } {
  const proc = Bun.spawnSync(['git', '-C', dir, ...args])
  return {
    ok: proc.exitCode === 0,
    out: proc.stdout.toString(),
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
  // The marker lives next to the checkout, never inside it: a cloned tree is untrusted
  // input and could carry a symlink at the marker's path.
  const marker = `${dir}.clone.json`
  const expected = JSON.stringify({ url: redactUrl(url), ref })
  if (existsSync(join(dir, '.git')) && existsSync(marker) && !refresh) {
    try {
      const seen = JSON.parse(readFileSync(marker, 'utf8')) as { url?: string; ref?: string | null }
      if (JSON.stringify({ url: seen.url ?? null, ref: seen.ref ?? null }) === expected) return { dir, cached: true }
    } catch {
      // A damaged marker means the cache cannot be trusted; fall through and re-clone.
    }
  }
  mkdirSync(join('.cache', 'repos'), { recursive: true })
  const fresh = `${dir}.tmp-${process.pid}`
  rmSync(fresh, { recursive: true, force: true })
  let proc
  if (ref === null) {
    proc = Bun.spawnSync(['git', 'clone', '--depth', '1', '--single-branch', url, fresh])
  } else {
    // `--branch` cannot take a commit sha, so fetch the exact ref and detach.
    const init = Bun.spawnSync(['git', 'init', '-q', fresh])
    if (init.exitCode !== 0) throw new Error(`git init failed: ${init.stderr.toString().trim()}`)
    const remote = Bun.spawnSync(['git', '-C', fresh, 'remote', 'add', 'origin', url])
    if (remote.exitCode !== 0) throw new Error(`git remote add failed: ${remote.stderr.toString().trim()}`)
    const fetched = Bun.spawnSync(['git', '-C', fresh, 'fetch', '--depth', '1', 'origin', ref])
    if (fetched.exitCode !== 0) throw new Error(`git fetch ${ref} failed: ${redactUrl(fetched.stderr.toString().trim())}`)
    proc = Bun.spawnSync(['git', '-C', fresh, 'checkout', '-q', '--detach', 'FETCH_HEAD'])
  }
  if ((proc?.exitCode ?? 1) !== 0) {
    rmSync(fresh, { recursive: true, force: true })
    throw new Error(`git clone ${redactUrl(url)} failed: ${(redactUrl(stderrOf(proc)) ?? "").slice(0, 400)}`)
  }
  // Never keep embedded credentials in the cached clone's remote.
  const safeUrl = redactUrl(url) ?? url
  if (safeUrl !== url) Bun.spawnSync(['git', '-C', fresh, 'remote', 'set-url', 'origin', safeUrl])
  rmSync(dir, { recursive: true, force: true })
  const moved = Bun.spawnSync(['mv', fresh, dir])
  if (moved.exitCode !== 0) throw new Error(`could not activate the clone: ${stderrOf(moved)}`)
  rmSync(marker, { force: true })
  writeFileSync(marker, `${expected}\n`, { flag: 'wx' })
  return { dir, cached: false }
}

interface Candidate {
  abs: string
  rel: string
  bytes: number
  untracked: boolean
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
    out.push({ abs, rel: relative(root, abs).split(sep).join('/'), bytes: size, untracked: false })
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
  let cached = false
  const displayTarget = redactUrl(target) ?? target
  if (isRemote(target)) {
    if (options.noClone) throw new Error(`--repo ${target} is remote and cloning is disabled for this call`)
    const cloned = cloneRepo(target, ref, options.refresh ?? false)
    root = resolve(cloned.dir)
    source = 'clone'
    cached = cloned.cached
  } else {
    root = resolve(target)
    source = 'local'
    if (!existsSync(root)) throw new Error(`--repo path does not exist: ${target}`)
    if (!statSync(root).isDirectory()) throw new Error(`--repo path is not a directory: ${target}`)
    if (ref !== null) throw new Error('--ref only applies to a remote --repo URL')
  }

  const insideGit = git(root, ['rev-parse', '--is-inside-work-tree']).ok
  if (!insideGit && hasGitAncestor(root)) {
    // Inside a checkout but git cannot answer: walking would ignore .gitignore.
    throw new Error(`${root} is inside a git checkout but git cannot read it; refusing to walk it`)
  }
  const isGit = insideGit
  let head: string | null = null
  let origin: string | null = null
  let dirty = false
  let selection: RepoInfo['selection'] = 'walk'
  const candidates: Candidate[] = []
  let untracked = 0
  const skippedCandidates = { tooLarge: 0, symlink: 0, outside: 0 }
  if (isGit) {
    const rev = git(root, ['rev-parse', 'HEAD'])
    head = rev.ok ? rev.out : null
    const remote = git(root, ['remote', 'get-url', 'origin'])
    origin = remote.ok ? redactUrl(remote.out) : null
    const status = git(root, ['status', '--porcelain', '--', ...exts.map((e) => `*.${e}`)])
    dirty = status.ok && status.out !== ''
    if (dirty) warnings.push('the tree has uncommitted changes to the files being read; line numbers may not match any commit')

    // git's own view: tracked files plus untracked files that are not ignored. This is
    // also what keeps .gitignore'd material (notes, local audit files) out of the
    // context that leaves the machine. If git cannot answer, fall back to walking.
    const tracked = gitRaw(root, ['ls-files', '-z', '--cached'])
    const others = gitRaw(root, ['ls-files', '-z', '--others', '--exclude-standard'])
    // Failing open here would silently send ignored material (notes, secrets) to the
    // model. A checkout whose file list cannot be read is an error, not a walk.
    if (!tracked.ok) throw new Error(`git ls-files failed in ${root}: ${tracked.err.slice(0, 200)}`)
    if (!others.ok) throw new Error(`git ls-files --others failed in ${root}: ${others.err.slice(0, 200)}`)
    selection = 'git'
    const untrackedSet = new Set(others.out.split('\0').filter((p) => p !== ''))
    const realRoot = realpathSync(root)
    const extSet = new Set(exts)
    const paths = [...new Set([...tracked.out.split('\0'), ...untrackedSet])].filter((p) => p !== '')
    for (const rel of paths.sort()) {
      const ext = rel.includes('.') ? (rel.split('.').pop() ?? '').toLowerCase() : ''
      if (!extSet.has(ext)) continue
      const abs = join(root, rel)
      let st
      try {
        st = lstatSync(abs)
      } catch {
        continue
      }
      if (st.isSymbolicLink()) {
        skippedCandidates.symlink++
        continue
      }
      if (!st.isFile()) continue
      // A path can still escape the tree through an intermediate link.
      const real = realpathSync(abs)
      if (!real.startsWith(`${realRoot}${sep}`) && real !== realRoot) {
        skippedCandidates.outside++
        continue
      }
      candidates.push({ abs, rel, bytes: st.size, untracked: untrackedSet.has(rel) })
    }
  } else if (source === 'local') {
    warnings.push('not a git checkout: the measured tree has no commit id, so the run cannot be reproduced from a pinned ref')
  }
  if (selection === 'walk') {
    walk(root, root, new Set(exts), candidates)
    candidates.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
  }

  const skipped = { tooLarge: 0, overFileCap: 0, overCharCap: 0, symlink: skippedCandidates.symlink, outside: skippedCandidates.outside }
  const sources: Source[] = []
  let chars = 0
  for (const candidate of candidates) {
    if (candidate.bytes >= MAX_FILE_BYTES) {
      skipped.tooLarge++
      continue
    }
    if (sources.length >= maxFiles) {
      skipped.overFileCap++
      continue
    }
    const raw = readFileSync(candidate.abs)
    const text = normaliseText(raw.toString('utf8'))
    // Measure the string that would be sent, not the byte count that arrived:
    // UTF-8 bytes and UTF-16 characters are not the same budget.
    if (chars + text.length > maxChars) {
      skipped.overCharCap++
      continue
    }
    chars += text.length
    sources.push({ path: candidate.rel, bytes: raw.byteLength, sha256: sha256(text), text, lines: splitLines(text) })
    if (candidate.untracked) untracked++
  }

  if (sources.length === 0) {
    throw new Error(`no matching source files under ${root} (looked for: ${exts.map((e) => `*.${e}`).join(', ')})`)
  }
  const truncated = skipped.tooLarge + skipped.overFileCap + skipped.overCharCap + skipped.symlink + skipped.outside > 0
  if (truncated) {
    warnings.push(
      `the tree was cut: ${sources.length} files read; dropped ${skipped.overFileCap} by --max-files=${maxFiles}, ` +
        `${skipped.overCharCap} that did not fit --max-chars=${maxChars}, ${skipped.tooLarge} larger than ${MAX_FILE_BYTES} bytes, ` +
        `${skipped.symlink} symlinks, ${skipped.outside} paths that resolve outside the tree. ` +
        'Files are visited in path order and the ones that fit are kept, so the measured set is a subset of the tree, not a prefix.',
    )
  }
  if (untracked > 0) {
    warnings.push(`${untracked} untracked file(s) that git does not ignore were included; their contents are sent to the model`)
  }

  return {
    sources,
    warnings,
    info: {
      target: displayTarget,
      path: root,
      source,
      cached,
      selection,
      head: head !== null && head !== '' ? head : null,
      dirty,
      origin,
      ref,
      files: sources.length,
      untracked,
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
