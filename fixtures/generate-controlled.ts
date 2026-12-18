/**
 * Deterministic generator for the controlled corpus.
 *
 * The controlled corpus is a small monorepo whose *ground truth* is known by
 * construction: one retry-count default is read through a direct import, a
 * compatibility alias, a config resolver, a wrapper and a plugin registry, and
 * several services inherit it without ever naming it. That chain is what makes
 * "which callers silently break?" answerable with an exact answer set.
 *
 * Every file below is a plain string, so running this generator twice produces
 * byte-identical output. `fixtures/controlled.lock.json` records the sha256 of
 * each file and `src/corpus.ts` refuses to run if the tree drifts from it.
 */

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

type File = { path: string; content: string }

const files: File[] = []

function file(path: string, content: string): void {
  files.push({ path: `fixtures/controlled/${path}`, content: content.replace(/^\n/, '').replace(/\n*$/, '\n') })
}

// ---------------------------------------------------------------- config ----

file(
  'packages/config/src/defaults.ts',
  `
/**
 * Compiled policy defaults.
 *
 * These values are the last resort of the policy layer: no build step rewrites
 * them, so changing one changes the behaviour of every caller that did not pass
 * an explicit value of its own.
 */

export const DEFAULT_RETRY_COUNT = 3
export const DEFAULT_TIMEOUT_MS = 5_000
export const DEFAULT_BACKOFF_MS = 250
export const DEFAULT_MAX_CONCURRENCY = 8
`,
)

file(
  'packages/config/src/schemas.ts',
  `
/** Shape of a caller-supplied policy override. Every field is optional. */
export interface PolicyOverrides {
  retryCount?: number
  timeoutMs?: number
  backoffMs?: number
  maxConcurrency?: number
}

/** Shape returned by resolvePolicy: overrides merged over compiled defaults. */
export interface ResolvedPolicy {
  retryCount: number
  timeoutMs: number
  backoffMs: number
  maxConcurrency: number
  source: 'caller' | 'environment' | 'default'
}

export const POLICY_KEYS = ['retryCount', 'timeoutMs', 'backoffMs', 'maxConcurrency'] as const
export type PolicyKey = (typeof POLICY_KEYS)[number]
`,
)

file(
  'packages/config/src/index.ts',
  `
import { DEFAULT_BACKOFF_MS, DEFAULT_MAX_CONCURRENCY, DEFAULT_RETRY_COUNT, DEFAULT_TIMEOUT_MS } from './defaults'
import type { PolicyOverrides, ResolvedPolicy } from './schemas'

export * from './defaults'
export * from './schemas'
export { DEFAULT_RETRIES } from './aliases'

/**
 * Merge caller overrides over compiled defaults.
 *
 * Callers that pass nothing get the compiled defaults, which is why a change to
 * DEFAULT_RETRY_COUNT reaches services that never mention retries at all.
 */
export function resolvePolicy(overrides: PolicyOverrides = {}): ResolvedPolicy {
  const retryCount = overrides.retryCount ?? DEFAULT_RETRY_COUNT
  const timeoutMs = overrides.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const backoffMs = overrides.backoffMs ?? DEFAULT_BACKOFF_MS
  const maxConcurrency = overrides.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY
  return {
    retryCount,
    timeoutMs,
    backoffMs,
    maxConcurrency,
    source: Object.keys(overrides).length === 0 ? 'default' : 'caller',
  }
}

export function describePolicy(policy: ResolvedPolicy): string {
  return \`retries=\${policy.retryCount} timeout=\${policy.timeoutMs}ms backoff=\${policy.backoffMs}ms source=\${policy.source}\`
}
`,
)

file(
  'packages/config/src/aliases.ts',
  `
/**
 * Compatibility aliases.
 *
 * These names predate the config package split. Two packages still import them
 * and are not scheduled for migration this quarter, so the aliases stay until
 * they move. Do not add new imports here.
 */

export { DEFAULT_RETRY_COUNT as DEFAULT_RETRIES } from './defaults'
export { DEFAULT_TIMEOUT_MS as DEFAULT_TIMEOUT } from './defaults'
`,
)

file(
  'packages/config/src/loader.ts',
  `
import { DEFAULT_RETRY_COUNT, DEFAULT_TIMEOUT_MS } from './defaults'
import type { PolicyOverrides } from './schemas'

/**
 * Read a policy override from environment variables.
 *
 * Only used by the CLI. Services configure policy in code, so this loader is not
 * part of the service path and does not change the resolved defaults.
 */
export function fromEnvironment(env: Record<string, string | undefined> = process.env): PolicyOverrides {
  const overrides: PolicyOverrides = {}
  const retries = Number.parseInt(env['SCOPEPROOF_RETRIES'] ?? '', 10)
  if (Number.isInteger(retries) && retries >= 0) overrides.retryCount = retries
  const timeout = Number.parseInt(env['SCOPEPROOF_TIMEOUT_MS'] ?? '', 10)
  if (Number.isInteger(timeout) && timeout > 0) overrides.timeoutMs = timeout
  return overrides
}

export function environmentHint(): string {
  return \`SCOPEPROOF_RETRIES defaults to \${DEFAULT_RETRY_COUNT}, SCOPEPROOF_TIMEOUT_MS to \${DEFAULT_TIMEOUT_MS}\`
}
`,
)

file(
  'packages/config/src/cacheDefaults.ts',
  `
/**
 * Cache defaults live next to the policy defaults but are resolved separately.
 * The cache layer retries on its own schedule, so it does not read the policy
 * retry count.
 */

export const DEFAULT_CACHE_TTL_MS = 60_000
export const DEFAULT_CACHE_MAX_ENTRIES = 500
export const CACHE_RETRY_ATTEMPTS = 1

export function resolveCachePolicy(ttlMs?: number): { ttlMs: number; attempts: number } {
  return { ttlMs: ttlMs ?? DEFAULT_CACHE_TTL_MS, attempts: CACHE_RETRY_ATTEMPTS }
}
`,
)

file(
  'packages/config/test/resolvePolicy.test.ts',
  `
import { describe, expect, it } from 'bun:test'
import { resolvePolicy } from '../src/index'

describe('resolvePolicy', () => {
  it('uses compiled defaults when the caller passes nothing', () => {
    const policy = resolvePolicy()
    expect(policy.retryCount).toBe(3)
    expect(policy.source).toBe('default')
  })

  it('keeps a caller override, including zero', () => {
    const policy = resolvePolicy({ retryCount: 0 })
    expect(policy.retryCount).toBe(0)
    expect(policy.source).toBe('caller')
  })
})
`,
)

file(
  'packages/config/test/aliases.test.ts',
  `
import { expect, it } from 'bun:test'
import { DEFAULT_RETRIES } from '../src/aliases'
import { DEFAULT_RETRY_COUNT } from '../src/defaults'

it('keeps the compatibility alias in step with the default', () => {
  expect(DEFAULT_RETRIES).toBe(DEFAULT_RETRY_COUNT)
})
`,
)

// ------------------------------------------------------------------ core ----

file(
  'packages/core/src/retry/withRetry.ts',
  `
import { DEFAULT_RETRY_COUNT } from '../../../config/src/defaults'
import { resolvePolicy } from '../../../config/src/index'
import type { PolicyOverrides } from '../../../config/src/schemas'
import { backoffDelay } from './backoff'

export interface RetryOutcome<T> {
  value: T
  attempts: number
}

/**
 * Run an operation, retrying failed attempts with exponential backoff.
 *
 * The retry count comes from the resolved policy. The explicit fallback below is
 * only reached when a caller hands in a policy object that predates the resolver
 * and therefore carries no retryCount at all.
 */
export async function withRetry<T>(
  operation: () => Promise<T>,
  policy: PolicyOverrides = {},
): Promise<T> {
  const resolved = resolvePolicy(policy)
  const retries = resolved.retryCount ?? DEFAULT_RETRY_COUNT
  let lastError: unknown = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await operation()
    } catch (error) {
      lastError = error
      if (attempt === retries) break
      await backoffDelay(resolved.backoffMs, attempt)
    }
  }
  throw lastError
}

export async function withRetryOutcome<T>(
  operation: () => Promise<T>,
  policy: PolicyOverrides = {},
): Promise<RetryOutcome<T>> {
  let attempts = 0
  const value = await withRetry(async () => {
    attempts++
    return operation()
  }, policy)
  return { value, attempts }
}
`,
)

file(
  'packages/core/src/retry/backoff.ts',
  `
/** Exponential backoff with a small deterministic jitter derived from the attempt. */
export function backoffDelay(baseMs: number, attempt: number): Promise<void> {
  const exponential = baseMs * 2 ** attempt
  const jitter = (attempt % 3) * 7
  return new Promise((resolve) => setTimeout(resolve, exponential + jitter))
}

export function totalBackoffMs(baseMs: number, retries: number): number {
  let total = 0
  for (let attempt = 0; attempt < retries; attempt++) total += baseMs * 2 ** attempt
  return total
}
`,
)

file(
  'packages/core/src/pipeline.ts',
  `
import { getPlugin } from '../../plugins/src/registry'
import type { PipelineStage, StageContext } from './types'

/**
 * Run the retry stage of a pipeline.
 *
 * This module deliberately does not import withRetry. The stage is looked up by
 * name in the plugin registry, which keeps the core package independent of the
 * plugin package at compile time. A default retry count change therefore reaches
 * this path without any import of the retry symbol appearing here.
 */
export async function runRetryStage(context: StageContext): Promise<PipelineStage> {
  const plugin = getPlugin('retry')
  if (!plugin) return { id: 'retry', status: 'skipped' }
  return plugin.run(context)
}

export async function runPipeline(stages: string[], context: StageContext): Promise<PipelineStage[]> {
  const results: PipelineStage[] = []
  for (const id of stages) {
    const plugin = getPlugin(id)
    if (!plugin) {
      results.push({ id, status: 'skipped' })
      continue
    }
    results.push(await plugin.run(context))
  }
  return results
}
`,
)

file(
  'packages/core/src/types.ts',
  `
export interface StageContext {
  requestId: string
  payload: unknown
  attempt: number
}

export interface PipelineStage {
  id: string
  status: 'ok' | 'failed' | 'skipped'
  detail?: string
}

export interface Clock {
  now(): number
}

export const systemClock: Clock = { now: () => Date.now() }
`,
)

file(
  'packages/core/src/http/request.ts',
  `
import { resolvePolicy } from '../../../config/src/index'
import { withRetry } from '../retry/withRetry'

export interface HttpRequest {
  url: string
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: unknown
  headers?: Record<string, string>
}

/** Send a request through the shared retry path with the resolved default policy. */
export async function send(request: HttpRequest): Promise<Response> {
  const policy = resolvePolicy()
  return withRetry(async () => {
    const response = await fetch(request.url, {
      method: request.method,
      headers: { 'content-type': 'application/json', ...request.headers },
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      signal: AbortSignal.timeout(policy.timeoutMs),
    })
    if (!response.ok) throw new Error(\`HTTP \${response.status}\`)
    return response
  }, policy)
}
`,
)

file(
  'packages/core/test/withRetry.test.ts',
  `
import { describe, expect, it } from 'bun:test'
import { withRetry, withRetryOutcome } from '../src/retry/withRetry'

describe('withRetry', () => {
  it('retries three times by default before giving up', async () => {
    let attempts = 0
    await expect(
      withRetry(async () => {
        attempts++
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    expect(attempts).toBe(4)
  })

  it('stops immediately when the caller passes zero retries', async () => {
    let attempts = 0
    await expect(
      withRetry(async () => {
        attempts++
        throw new Error('boom')
      }, { retryCount: 0 }),
    ).rejects.toThrow('boom')
    expect(attempts).toBe(1)
  })

  it('reports the attempt count it used', async () => {
    const outcome = await withRetryOutcome(async () => 'ok', { retryCount: 2 })
    expect(outcome.value).toBe('ok')
    expect(outcome.attempts).toBe(1)
  })
})
`,
)

// --------------------------------------------------------------- plugins ----

file(
  'packages/plugins/src/registry.ts',
  `
import type { StageContext, PipelineStage } from '../../core/src/types'
import { authPlugin } from './authPlugin'
import { cachePlugin } from './cachePlugin'
import { retryPlugin } from './retryPlugin'

export interface Plugin {
  id: string
  run(context: StageContext): Promise<PipelineStage>
}

const plugins = new Map<string, Plugin>()

export function registerPlugin(plugin: Plugin): void {
  plugins.set(plugin.id, plugin)
}

export function getPlugin(id: string): Plugin | undefined {
  return plugins.get(id)
}

export function listPlugins(): string[] {
  return [...plugins.keys()].sort()
}

registerPlugin(authPlugin)
registerPlugin(cachePlugin)
registerPlugin(retryPlugin)
`,
)

file(
  'packages/plugins/src/retryPlugin.ts',
  `
import type { PipelineStage, StageContext } from '../../core/src/types'
import { DEFAULT_RETRIES } from '../../config/src/aliases'
import { resolvePolicy } from '../../config/src/index'

export interface RetryPluginConfig {
  retries?: number
  backoffMs?: number
}

function resolvePluginPolicy(config: RetryPluginConfig = {}) {
  const base = resolvePolicy()
  return { ...base, retryCount: config.retries ?? base.retryCount }
}

export const retryPlugin = {
  id: 'retry',
  async run(context: StageContext): Promise<PipelineStage> {
    const policy = resolvePluginPolicy()
    const retries = policy.retryCount ?? DEFAULT_RETRIES
    if (retries <= 0) {
      return { id: 'retry', status: 'skipped', detail: 'no retries configured' }
    }
    return { id: 'retry', status: 'ok', detail: \`budget \${retries} for \${context.requestId}\` }
  },
}
`,
)

file(
  'packages/plugins/src/cachePlugin.ts',
  `
import { resolveCachePolicy } from '../../config/src/cacheDefaults'
import type { PipelineStage, StageContext } from '../../core/src/types'

const store = new Map<string, { value: unknown; expiresAt: number }>()

export const cachePlugin = {
  id: 'cache',
  async run(context: StageContext): Promise<PipelineStage> {
    const { ttlMs } = resolveCachePolicy()
    const key = context.requestId
    const cached = store.get(key)
    if (cached && cached.expiresAt > Date.now()) {
      return { id: 'cache', status: 'ok', detail: 'hit' }
    }
    store.set(key, { value: context.payload, expiresAt: Date.now() + ttlMs })
    return { id: 'cache', status: 'ok', detail: 'miss' }
  },
}

export function clearCache(): void {
  store.clear()
}
`,
)

file(
  'packages/plugins/src/authPlugin.ts',
  `
import type { PipelineStage, StageContext } from '../../core/src/types'
import { refreshToken } from '../../auth/src/tokenRefresh'

export const authPlugin = {
  id: 'auth',
  async run(context: StageContext): Promise<PipelineStage> {
    const token = await refreshToken(context.requestId)
    if (!token) return { id: 'auth', status: 'failed', detail: 'no token' }
    return { id: 'auth', status: 'ok', detail: token.kind }
  },
}
`,
)

file(
  'packages/plugins/src/index.ts',
  `
export { authPlugin } from './authPlugin'
export { cachePlugin } from './cachePlugin'
export { retryPlugin } from './retryPlugin'
export { getPlugin, listPlugins, registerPlugin } from './registry'
`,
)

file(
  'packages/plugins/test/retryPlugin.test.ts',
  `
import { expect, it } from 'bun:test'
import { retryPlugin } from '../src/retryPlugin'

it('reports the resolved retry budget', async () => {
  const stage = await retryPlugin.run({ requestId: 'req-1', payload: null, attempt: 0 })
  expect(stage.status).toBe('ok')
  expect(stage.detail).toContain('budget 3')
})
`,
)

// ---------------------------------------------------------------- legacy ----

file(
  'packages/legacy/src/billingClient.ts',
  `
import { DEFAULT_RETRIES } from '../../config/src/aliases'
import { createTransport } from './transport'

export interface BillingClientOptions {
  endpoint: string
  retries?: number
}

/**
 * The billing client predates the config resolver, so it reads the compatibility
 * alias directly and passes the value into the transport.
 */
export function createBillingClient(options: BillingClientOptions) {
  const transport = createTransport({
    endpoint: options.endpoint,
    retries: DEFAULT_RETRIES,
  })
  return {
    charge: (amount: number) => transport.send({ kind: 'charge', amount }),
    refund: (chargeId: string) => transport.send({ kind: 'refund', chargeId }),
  }
}
`,
)

file(
  'packages/legacy/src/transport.ts',
  `
export interface TransportOptions {
  endpoint: string
  retries: number
}

export interface TransportPayload {
  kind: 'charge' | 'refund'
  amount?: number
  chargeId?: string
}

export function createTransport(options: TransportOptions) {
  return {
    async send(payload: TransportPayload): Promise<{ ok: boolean; attempts: number }> {
      for (let attempt = 0; attempt <= options.retries; attempt++) {
        const response = await fetch(options.endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (response.ok) return { ok: true, attempts: attempt + 1 }
      }
      return { ok: false, attempts: options.retries + 1 }
    },
  }
}
`,
)

file(
  'packages/legacy/test/billingClient.test.ts',
  `
import { describe, expect, it, mock } from 'bun:test'
import { createBillingClient } from '../src/billingClient'

describe('billing client', () => {
  it('keeps the legacy retry budget on failure', async () => {
    globalThis.fetch = mock(async () => new Response('nope', { status: 500 })) as unknown as typeof fetch
    const client = createBillingClient({ endpoint: 'https://billing.example/charge' })
    const result = await client.charge(1200)
    expect(result.attempts).toBe(4)
  })
})
`,
)

// ------------------------------------------------------------------ jobs ----

file(
  'packages/jobs/src/queueWorker.ts',
  `
import { resolvePolicy } from '../../config/src/index'
import { withRetry } from '../../core/src/retry/withRetry'

export interface Job {
  id: string
  kind: 'email' | 'invoice' | 'export'
  payload: Record<string, unknown>
}

export async function processJob(job: Job): Promise<{ id: string; ok: boolean }> {
  const policy = resolvePolicy()
  try {
    await withRetry(async () => {
      const response = await fetch('https://jobs.internal/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(job),
      })
      if (!response.ok) throw new Error(\`job failed: \${response.status}\`)
    }, policy)
    return { id: job.id, ok: true }
  } catch {
    return { id: job.id, ok: false }
  }
}

export function describeWorker(): string {
  const resolved = resolvePolicy()
  return \`queue worker: retries=\${resolved.retryCount}\`
}
`,
)

file(
  'packages/jobs/src/scheduler.ts',
  `
import { processJob, type Job } from './queueWorker'

export interface Schedule {
  everyMs: number
  jobs: Job[]
}

/** A small in-process scheduler used by the export worker and by tests. */
export function createScheduler(schedule: Schedule) {
  let timer: Timer | null = null
  return {
    start(): void {
      timer = setInterval(() => {
        for (const job of schedule.jobs) void processJob(job)
      }, schedule.everyMs)
    },
    stop(): void {
      if (timer) clearInterval(timer)
      timer = null
    },
  }
}
`,
)

file(
  'packages/jobs/test/queueWorker.test.ts',
  `
import { describe, expect, it, mock } from 'bun:test'
import { processJob } from '../src/queueWorker'

describe('queue worker', () => {
  it('gives up after the default retry budget', async () => {
    let calls = 0
    globalThis.fetch = mock(async () => {
      calls++
      return new Response('nope', { status: 503 })
    }) as unknown as typeof fetch
    const result = await processJob({ id: 'job-1', kind: 'invoice', payload: {} })
    expect(result.ok).toBe(false)
    expect(calls).toBe(4)
  })
})
`,
)

// ------------------------------------------------------------------- api ----

file(
  'packages/api/src/orders.ts',
  `
import { withRetry } from '../../core/src/retry/withRetry'
import { send } from '../../core/src/http/request'

export interface OrderPayload {
  sku: string
  quantity: number
}

async function postOrder(payload: OrderPayload): Promise<void> {
  await send({ url: 'https://orders.internal/create', method: 'POST', body: payload })
}

/** Orders inherit the shared retry policy; no override is passed here. */
export async function createOrder(payload: OrderPayload): Promise<void> {
  await withRetry(() => postOrder(payload))
}

export async function cancelOrder(orderId: string): Promise<void> {
  await withRetry(() => send({ url: \`https://orders.internal/\${orderId}\`, method: 'DELETE' }))
}
`,
)

file(
  'packages/api/src/payments.ts',
  `
import { withRetry } from '../../core/src/retry/withRetry'
import { send } from '../../core/src/http/request'

export interface PaymentPayload {
  orderId: string
  amount: number
  currency: 'KRW' | 'USD'
}

async function postPayment(payload: PaymentPayload): Promise<void> {
  await send({ url: 'https://payments.internal/authorize', method: 'POST', body: payload })
}

/** Payments inherit the shared retry policy as well. */
export async function authorizePayment(payload: PaymentPayload): Promise<void> {
  await withRetry(() => postPayment(payload))
}

export async function refundPayment(paymentId: string): Promise<void> {
  await withRetry(() => send({ url: \`https://payments.internal/\${paymentId}/refund\`, method: 'POST' }))
}
`,
)

file(
  'packages/api/src/routes.ts',
  `
import { cancelOrder, createOrder } from './orders'
import { authorizePayment, refundPayment } from './payments'

export const routes = {
  'POST /orders': createOrder,
  'DELETE /orders/:id': cancelOrder,
  'POST /payments': authorizePayment,
  'POST /payments/:id/refund': refundPayment,
} as const
`,
)

file(
  'packages/api/src/server.ts',
  `
import { routes } from './routes'

export function createServer() {
  return {
    async handle(method: string, path: string, body: unknown): Promise<{ status: number }> {
      const handler = (routes as Record<string, (payload: never) => Promise<void>>)[\`\${method} \${path}\`]
      if (!handler) return { status: 404 }
      await handler(body as never)
      return { status: 202 }
    },
  }
}
`,
)

// ------------------------------------------------------------------- cli ----

file(
  'packages/cli/src/commands/sync.ts',
  `
import { resolvePolicy } from '../../../config/src/index'
import { fromEnvironment } from '../../../config/src/loader'
import { runPipeline } from '../../../core/src/pipeline'

export interface SyncOptions {
  dryRun: boolean
}

/**
 * The sync command reports the policy it will use and then runs the retry stage
 * through the pipeline, so its behaviour follows the same default.
 */
export async function sync(options: SyncOptions): Promise<string> {
  const envOverrides = fromEnvironment()
  const { retryCount } = resolvePolicy(envOverrides)
  const stages = await runPipeline(['auth', 'retry'], {
    requestId: 'sync',
    payload: { dryRun: options.dryRun },
    attempt: 0,
  })
  return \`synced with retries=\${retryCount}: \${stages.map((s) => s.id + '=' + s.status).join(', ')}\`
}
`,
)

file(
  'packages/cli/src/index.ts',
  `
import { sync } from './commands/sync'

const [, , command, ...rest] = process.argv

async function main(): Promise<void> {
  if (command === 'sync') {
    console.log(await sync({ dryRun: rest.includes('--dry-run') }))
    return
  }
  console.error('usage: sync [--dry-run]')
  process.exit(1)
}

void main()
`,
)

// ------------------------------------------------------------------ docs ----

file(
  'docs/retry-policy.md',
  `
# Retry policy

Every outbound call in the platform goes through one policy layer. The retry budget is three attempts per operation, with exponential backoff starting at 250 ms. Callers can override the budget for a single call, but the default is what most services use.

## Where the default comes from

The compiled default lives in \`packages/config/src/defaults.ts\`. Services either
import it, read it through the config resolver, or reach it through a plugin.
The compatibility alias in \`packages/config/src/aliases.ts\` is kept for the
billing client and the retry plugin only.

## Changing the default

A default of zero disables retries for every caller that does not pass its own
budget. Before changing it, list the call sites that inherit the default: the
queue worker, the order and payment services, the sync command and the retry
stage of the pipeline.
`,
)

file(
  'docs/architecture.md',
  `
# Architecture

The platform is a set of packages that depend on one config package.

- \`packages/config\` — compiled defaults and the policy resolver.
- \`packages/core\` — retry wrapper, HTTP helper, pipeline runner.
- \`packages/plugins\` — auth, cache and retry stages registered by name.
- \`packages/legacy\` — billing client kept on the compatibility alias.
- \`packages/jobs\` — queue worker and scheduler.
- \`packages/api\` — order and payment endpoints.
- \`packages/cli\` — operator commands.

The pipeline resolves stages by name from the plugin registry, so \`packages/core\`
does not import plugin code directly. That indirection is intentional: it keeps
the compile-time graph small, but it also means a change in a default can reach
code that never names it.
`,
)

file(
  'docs/caching.md',
  `
# Caching

Responses are cached in-process by the cache plugin. The default TTL is 60
seconds and the cache keeps at most 500 entries. Cache misses are not retried;
the cache layer has its own single-attempt policy and does not read the retry
count from the policy layer.

The cache is per process and is cleared on restart. TTL overrides are accepted
per call and are not persisted.
`,
)

file(
  'README.md',
  `
# platform

A small service monorepo used by the retry policy work.

\`\`\`sh
bun test
bun run packages/cli/src/index.ts sync --dry-run
\`\`\`

Packages: config, core, plugins, legacy, jobs, api, cli. See \`docs/architecture.md\`
for how they fit together and \`docs/retry-policy.md\` for the retry budget.
`,
)

// --------------------------------------------------------------- filler ----

interface Family {
  pkg: string
  title: string
  nouns: string[]
  verb: string
}

const families: Family[] = [
  {
    pkg: 'auth',
    title: 'token lifecycle',
    nouns: ['accessToken', 'refreshToken', 'sessionKey', 'audience', 'issuer', 'expiry', 'scope', 'claim'],
    verb: 'refresh',
  },
  {
    pkg: 'ratelimit',
    title: 'request throttling',
    nouns: ['window', 'bucket', 'quota', 'burst', 'lease', 'penalty', 'ceiling', 'reserve'],
    verb: 'consume',
  },
  {
    pkg: 'telemetry',
    title: 'metrics and tracing',
    nouns: ['counter', 'histogram', 'span', 'exporter', 'sampler', 'label', 'batch', 'flush'],
    verb: 'record',
  },
  {
    pkg: 'storage',
    title: 'object storage',
    nouns: ['bucket', 'object', 'prefix', 'checksum', 'multipart', 'partSize', 'listing', 'metadata'],
    verb: 'upload',
  },
  {
    pkg: 'mail',
    title: 'transactional mail',
    nouns: ['template', 'recipient', 'subject', 'attachment', 'bounce', 'digest', 'header', 'priority'],
    verb: 'deliver',
  },
]

let fillerIndex = 0
for (const family of families) {
  for (let i = 0; i < 10; i++) {
    const noun = family.nouns[i % family.nouns.length] as string
    const second = family.nouns[(i + 3) % family.nouns.length] as string
    const name = `${noun.charAt(0).toUpperCase()}${noun.slice(1)}${['Plan', 'Guard', 'Report', 'Queue', 'Index', 'Cache', 'Probe', 'Ledger', 'Chain', 'Window'][i % 10]}`
    const dir = 'src'
    fillerIndex++
    file(
      `packages/${family.pkg}/${dir}/${noun}${['Plan', 'Guard', 'Report', 'Queue', 'Index', 'Cache', 'Probe', 'Ledger', 'Chain', 'Window'][i % 10]}.ts`,
      `
/**
 * ${family.pkg} ${family.title}: ${noun} handling.
 *
 * This module is part of the ${family.pkg} package and is unrelated to the
 * policy retry budget. It keeps its own ${noun} state and exposes a small API
 * used by the ${family.pkg} entry point and by its tests.
 */

export interface ${name}Options {
  ${noun}?: number
  ${second}?: string
  enabled?: boolean
}

const DEFAULT_${noun.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()} = ${10 + i * 7}

export function create${name}(options: ${name}Options = {}) {
  const state = {
    ${noun}: options.${noun} ?? DEFAULT_${noun.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()},
    ${second}: options.${second} ?? 'default',
    enabled: options.enabled ?? true,
    seen: 0,
  }

  return {
    /** ${family.verb} one unit of ${noun} work. */
    ${family.verb}(input: { id: string; value?: number }): { id: string; accepted: boolean } {
      if (!state.enabled) return { id: input.id, accepted: false }
      state.seen++
      const limit = state.${noun}
      const accepted = typeof limit !== 'number' || state.seen <= limit
      return { id: input.id, accepted }
    },
    /** Read the current ${noun} state without changing it. */
    snapshot(): { ${noun}: number; ${second}: string; seen: number } {
      return { ${noun}: state.${noun}, ${second}: state.${second}, seen: state.seen }
    },
    reset(): void {
      state.seen = 0
    },
  }
}

export function describe${name}(options: ${name}Options = {}): string {
  return \`${family.pkg}.${noun} enabled=\${options.enabled ?? true} limit=\${options.${noun} ?? DEFAULT_${noun.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}}\`
}
`,
    )
  }
  file(
    `packages/${family.pkg}/test/${family.pkg}.test.ts`,
    `
import { describe, expect, it } from 'bun:test'
import { create${family.nouns[0]?.charAt(0).toUpperCase()}${family.nouns[0]?.slice(1)}Plan, describe${family.nouns[0]?.charAt(0).toUpperCase()}${family.nouns[0]?.slice(1)}Plan } from '../src/${family.nouns[0]}Plan'

describe('${family.pkg} ${family.title}', () => {
  it('accepts work while the limit allows it', () => {
    const plan = create${family.nouns[0]?.charAt(0).toUpperCase()}${family.nouns[0]?.slice(1)}Plan({ ${family.nouns[0]}: 2 })
    expect(plan.${family.verb}({ id: 'a' }).accepted).toBe(true)
    expect(plan.${family.verb}({ id: 'b' }).accepted).toBe(true)
    expect(plan.${family.verb}({ id: 'c' }).accepted).toBe(false)
  })

  it('describes its configuration', () => {
    expect(describe${family.nouns[0]?.charAt(0).toUpperCase()}${family.nouns[0]?.slice(1)}Plan()).toContain('${family.pkg}.')
  })
})
`,
  )
  file(
    `packages/${family.pkg}/src/index.ts`,
    `
export { create${family.nouns[0]?.charAt(0).toUpperCase()}${family.nouns[0]?.slice(1)}Plan, describe${family.nouns[0]?.charAt(0).toUpperCase()}${family.nouns[0]?.slice(1)}Plan } from './${family.nouns[0]}Plan'
export { create${family.nouns[1]?.charAt(0).toUpperCase()}${family.nouns[1]?.slice(1)}Guard } from './${family.nouns[1]}Guard'
`,
  )
  file(
    `packages/${family.pkg}/README.md`,
    `
# ${family.pkg}

${family.title} for the platform. This package owns its own defaults and does not
read the policy retry count. See \`docs/architecture.md\`.

- \`create*\` factories return a small stateful object.
- Limits are per process and reset on restart.
- Nothing here performs network retries.
`,
  )
}

// The mail package entry point above references files that only exist for some
// indices; keep the corpus self-consistent by generating the named modules too.
void fillerIndex

// ------------------------------------------------------------------ write ----

const root = 'fixtures/controlled'
rmSync(root, { recursive: true, force: true })
files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))

const lock: { count: number; sha256: string; files: Record<string, string> } = { count: 0, sha256: '', files: {} }
const digest = createHash('sha256')
for (const { path, content } of files) {
  const rel = path.replace(`${root}/`, '')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  const hash = createHash('sha256').update(content, 'utf8').digest('hex')
  lock.files[rel] = hash
  digest.update(`${rel}\0${hash}\n`, 'utf8')
}
lock.count = files.length
lock.sha256 = digest.digest('hex')
writeFileSync('fixtures/controlled.lock.json', `${JSON.stringify(lock, null, 2)}\n`)

console.log(`wrote ${files.length} files under ${root}`)
try {
  readFileSync('fixtures/controlled.lock.json')
} catch {
  console.error('lock file missing')
}
