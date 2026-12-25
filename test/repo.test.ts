/**
 * Offline tests for generic `--repo` mode: loading, caps, CLI parsing, output
 * isolation, and the gold-free coverage measure. No network, no API key, no model.
 */

import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { agreementOf, assertSafeOut, coverageOf, parseRepoArgs, readGold, realCommand, spanCovers } from '../src/compare.ts'
import { hasGitAncestor, isRemote, loadRepo, redactUrl, repoSlug } from '../src/repo.ts'
import { resolveGold } from '../src/score.ts'
import type { Answer, GoldItem, Span } from '../src/types.ts'

const PROJECT_ROOT = resolve(import.meta.dir, '..')
const CONTROLLED = join(PROJECT_ROOT, 'fixtures', 'controlled')

describe('generic repository loading', () => {
  const loaded = loadRepo(CONTROLLED)

  it('reads the controlled tree as an arbitrary repository', () => {
    expect(loaded.info.files).toBe(101)
    expect(loaded.info.chars).toBeGreaterThan(50_000)
    expect(loaded.info.truncated).toBe(false)
    expect(loaded.info.exts).toContain('ts')
  })

  it('uses git to select files, so ignored material never enters the context', () => {
    expect(loaded.info.selection).toBe('git')
    const dir = mkdtempSync(join(tmpdir(), 'scopeproof-'))
    try {
      const run = (args: string[]): void => {
        const proc = Bun.spawnSync(['git', '-C', dir, ...args])
        if (proc.exitCode !== 0) throw new Error(proc.stderr.toString())
      }
      run(['init', '-q'])
      run(['config', 'user.email', 'test@example.com'])
      run(['config', 'user.name', 'test'])
      writeFileSync(join(dir, 'kept.ts'), 'export const kept = 1\n')
      writeFileSync(join(dir, '.gitignore'), 'secret.ts\n')
      writeFileSync(join(dir, 'secret.ts'), 'export const secret = 1\n')
      run(['add', '.gitignore', 'kept.ts'])
      run(['commit', '-q', '-m', 'init'])
      writeFileSync(join(dir, 'untracked.ts'), 'export const extra = 1\n')
      const repo = loadRepo(dir)
      expect(repo.sources.map((s) => s.path)).toEqual(['kept.ts', 'untracked.ts'])
      expect(repo.info.untracked).toBe(1)
      expect(repo.warnings.join(' ')).toContain('untracked')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('counts an untracked file only when it is actually included', () => {
    const dir = mkdtempSync(join(tmpdir(), 'scopeproof-cap-'))
    try {
      const run = (args: string[]): void => {
        const proc = Bun.spawnSync(['git', '-C', dir, ...args])
        if (proc.exitCode !== 0) throw new Error(proc.stderr.toString())
      }
      run(['init', '-q'])
      run(['config', 'user.email', 'test@example.com'])
      run(['config', 'user.name', 'test'])
      writeFileSync(join(dir, 'a.ts'), 'export const a = 1\n')
      run(['add', 'a.ts'])
      run(['commit', '-q', '-m', 'init'])
      writeFileSync(join(dir, 'b.ts'), 'export const b = 1\n')
      const capped = loadRepo(dir, { maxFiles: 1 })
      expect(capped.info.files).toBe(1)
      expect(capped.info.untracked).toBe(0)
      expect(capped.info.skipped.overFileCap).toBe(1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('sorts paths so a capped read is deterministic', () => {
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
    expect(() => loadRepo(CONTROLLED, { exts: ['tsx'] })).toThrow(/no matching source files/)
  })

  it('cuts at --max-files and says the tree was cut', () => {
    const capped = loadRepo(CONTROLLED, { maxFiles: 10 })
    expect(capped.info.files).toBe(10)
    expect(capped.info.truncated).toBe(true)
    expect(capped.info.skipped.overFileCap).toBe(91)
    expect(capped.warnings.join(' ')).toContain('the tree was cut')
  })

  it('cuts at --max-chars, measured in characters rather than bytes', () => {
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

  it('redacts credentials embedded in a remote URL', () => {
    expect(redactUrl('https://user:token@github.com/a/b.git')).toBe('https://github.com/a/b.git')
    expect(redactUrl('https://github.com/a/b.git')).toBe('https://github.com/a/b.git')
    expect(redactUrl(null)).toBeNull()
  })

  it('builds a stable artefact name from the origin and commit', () => {
    const slug = repoSlug({
      target: 'https://github.com/expressjs/express.git',
      path: '/tmp/x',
      source: 'clone',
      cached: false,
      selection: 'git',
      head: 'abcdef1234567890',
      dirty: false,
      origin: 'https://github.com/expressjs/express.git',
      ref: null,
      files: 1,
      untracked: 0,
      chars: 1,
      estTokens: 1,
      exts: ['ts'],
      skipped: { tooLarge: 0, overFileCap: 0, overCharCap: 0, symlink: 0, outside: 0 },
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

  it('accepts the --repo=value form that the dispatcher routes here', () => {
    const options = parseRepoArgs(['--repo=.', '--question=q', '--dry-run'])
    expect(options.repo).toBe('.')
    expect(options.question).toBe('q')
    expect(options.dryRun).toBe(true)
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

  it('rejects whole-number violations instead of truncating them', () => {
    expect(() => parseRepoArgs(['--repo', '.', '--question', 'q', '--top-k', '3.5'])).toThrow(/whole positive integer/)
    expect(() => parseRepoArgs(['--repo', '.', '--question', 'q', '--max-files', '5oops'])).toThrow(/whole positive integer/)
    expect(() => parseRepoArgs(['--repo', '.', '--question', 'q', '--max-chars', '0'])).toThrow(/whole positive integer/)
  })

  it('rejects a repository argument that embeds credentials or a query string', () => {
    for (const repo of [
      'https://user:token@github.com/a/b.git',
      'https://github.com/a/b.git?private_token=DEMO',
      'https://github.com/a/b.git?X-Amz-Signature=DEMO',
      'https://github.com/a/b.git#frag',
    ]) {
      expect(() => parseRepoArgs(['--repo', repo, '--question', 'q'])).toThrow(/must not carry credentials/)
    }
  })

  it('redacts credentials from the replay command and quotes shell metacharacters', () => {
    const command = realCommand(['--repo=https://user:token@github.com/a/b.git', '--question', 'Who uses $HOME?', '--dry-run'])
    expect(command).not.toContain('token')
    expect(command).toContain('--repo=https://github.com/a/b.git')
    expect(command).toContain(`'Who uses $HOME?'`)
    expect(command).not.toContain('--dry-run')
  })

  it('rejects flags that only mean something in the other mode', () => {
    expect(() => parseRepoArgs(['--repo', '.', '--question', 'q', '--arm', 'full', '--top-k', '8'])).toThrow(/--top-k only applies/)
    expect(() => parseRepoArgs(['--repo', '.', '--question', 'q', '--arm', 'nope'])).toThrow(/--arm must be/)
  })

  it('detects a git checkout from a subdirectory', () => {
    expect(hasGitAncestor(CONTROLLED)).toBe(true)
    expect(hasGitAncestor('/')).toBe(false)
  })

  it('rejects an output path that cannot be created', () => {
    const dir = mkdtempSync(join(tmpdir(), 'scopeproof-parent-'))
    try {
      const file = join(dir, 'README.md')
      writeFileSync(file, 'x\n')
      expect(() => assertSafeOut(join(file, 'child'), [dir], dir)).toThrow(/not a directory/)
      expect(() => assertSafeOut(file, [dir], dir)).toThrow(/existing file/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rejects a dangling output symlink', () => {
    const dir = mkdtempSync(join(tmpdir(), 'scopeproof-dangling-'))
    try {
      const out = join(dir, 'out')
      mkdirSync(out)
      symlinkSync(join(dir, 'missing-target'), join(out, 'results.json'))
      expect(() => assertSafeOut(out, [dir], dir)).toThrow(/symlink/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('output isolation', () => {
  const root = '/repo'

  it('keeps the published evidence and source out of reach', () => {
    for (const dir of ['results', 'report', 'fixtures', 'src', 'test', 'docs']) {
      expect(() => assertSafeOut(`${root}/${dir}`, [root])).toThrow(/may not write into/)
      expect(() => assertSafeOut(`${root}/${dir}/nested`, [root])).toThrow(/may not write into/)
    }
    expect(() => assertSafeOut(root, [root])).toThrow(/repository root/)
  })

  it('protects this project even when another tree is being analysed', () => {
    // --repo points at a subdirectory; --out results is relative to the cwd, which is
    // this project. The analysed root alone must not be the only protection.
    expect(() => assertSafeOut(join(PROJECT_ROOT, 'results'), ['/some/other/repo'])).toThrow(/may not write into results/)
    expect(() => assertSafeOut(join(PROJECT_ROOT, 'report', 'index.html'), ['/some/other/repo'])).toThrow(/may not write into report/)
  })

  it('resolves symlinked paths before deciding', () => {
    const dir = mkdtempSync(join(tmpdir(), 'scopeproof-out-'))
    try {
      const project = join(dir, 'project')
      mkdirSync(join(project, 'results'), { recursive: true })
      symlinkSync(project, join(dir, 'link'), 'dir')
      expect(() => assertSafeOut(join(dir, 'link', 'results'), [project], project)).toThrow(/may not write into results/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('allows the default output directory and anything else', () => {
    const base = mkdtempSync(join(tmpdir(), 'scopeproof-allow-'))
    try {
      const out = join(base, 'out', 'express-abc1234')
      expect(assertSafeOut(out, [base])).toBe(out)
      expect(assertSafeOut(join(tmpdir(), `scopeproof-run-${process.pid}`), [base])).toBe(join(tmpdir(), `scopeproof-run-${process.pid}`))
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})

describe('optional answer key', () => {
  it('reads anchors from a bare array or an object with requiredPaths', () => {
    const path = join(tmpdir(), `scopeproof-gold-${process.pid}.json`)
    writeFileSync(path, JSON.stringify({ gold: [{ path: 'packages/config/src/defaults.ts', contains: 'DEFAULT_RETRY_COUNT = 3', role: 'default' }], requiredPaths: ['packages/config/src/defaults.ts'] }))
    try {
      const gold = readGold(path)
      expect(gold.gold.length).toBe(1)
      expect(gold.requiredPaths).toEqual(['packages/config/src/defaults.ts'])
      const sources = loadRepo(CONTROLLED).sources
      expect(resolveGold(sources, gold.gold[0] as GoldItem).line).toBeGreaterThan(0)
      writeFileSync(path, JSON.stringify([{ path: 'a.ts', contains: 'x' }]))
      expect(readGold(path).gold.length).toBe(1)
    } finally {
      rmSync(path, { force: true })
    }
  })

  it('rejects a key whose anchors do not exist', () => {
    const path = join(tmpdir(), `scopeproof-gold-bad-${process.pid}.json`)
    writeFileSync(path, JSON.stringify([{ path: 'packages/config/src/defaults.ts', contains: 'NO_SUCH_STRING' }]))
    try {
      const sources = loadRepo(CONTROLLED).sources
      expect(() => resolveGold(sources, readGold(path).gold[0] as GoldItem)).toThrow(/not found/)
    } finally {
      rmSync(path, { force: true })
    }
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

  it('counts a location as visible only when a retrieved span contains it', () => {
    expect(spanCovers([{ path: 'a.ts', startLine: 10, endLine: 20 }], 'a.ts', 10)).toBe(true)
    expect(spanCovers([{ path: 'a.ts', startLine: 10, endLine: 20 }], 'a.ts', 20)).toBe(true)
    expect(spanCovers([{ path: 'a.ts', startLine: 10, endLine: 20 }], 'a.ts', 22)).toBe(false)
    expect(spanCovers([{ path: 'a.ts', startLine: 10, endLine: 20 }], 'b.ts', 15)).toBe(false)
  })

  it('reports agreement one-to-one, so the counts reconcile', () => {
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

  it('does not let one full location absorb two retrieval locations', () => {
    const goldLine = (defaults?.lines.findIndex((l) => l.includes('DEFAULT_RETRY_COUNT = 3')) ?? 0) + 1
    const full: Answer = {
      answer: 'f',
      affected: [{ path: 'packages/config/src/defaults.ts', line: goldLine, quote: 'export const DEFAULT_RETRY_COUNT = 3', why: '' }],
      citations: [],
    }
    const retrieval: Answer = {
      answer: 'r',
      affected: [
        { path: 'packages/config/src/defaults.ts', line: goldLine - 1, quote: 'export const DEFAULT_RETRY_COUNT = 3', why: '' },
        { path: 'packages/config/src/defaults.ts', line: goldLine + 1, quote: 'export const DEFAULT_RETRY_COUNT = 3', why: '' },
      ],
      citations: [],
    }
    const result = agreementOf(full, retrieval, sources)
    expect(result.both).toBe(1)
    expect(result.retrievalOnly).toBe(1)
    expect(result.fullOnly).toBe(0)
  })
})
