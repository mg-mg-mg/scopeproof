/**
 * Re-score stored responses against the current answer key.
 *
 * Raw model output is never re-requested here: every record in results.json keeps
 * the exact response text, so a corrected answer key, parser or citation rule can
 * be applied to the same measurements. This is how a fix to ground truth is
 * published without quietly changing what the model was asked.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadCorpus } from './corpus.ts'
import { parseAnswer, resolveCase, score } from './score.ts'
import { isStrictJson, summarise } from './run.ts'
import type { CaseDef, Manifest, Results, RunRecord } from './types.ts'

const outDir = process.argv.includes('--out') ? (process.argv[process.argv.indexOf('--out') + 1] as string) : 'results/'

function main(): void {
  const { cases } = JSON.parse(readFileSync('fixtures/cases.json', 'utf8')) as { cases: CaseDef[] }
  const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8')) as Manifest
  const previous = JSON.parse(readFileSync(join(outDir, 'results.json'), 'utf8')) as Results

  const controlled = loadCorpus('controlled')
  const hono = loadCorpus('hono')

  const gold: Record<string, ReturnType<typeof resolveCase>> = {}
  for (const def of cases) {
    gold[def.id] = resolveCase(def.corpus === 'controlled' ? controlled : hono, def)
  }

  const records: RunRecord[] = previous.records.map((record) => {
    const def = cases.find((c) => c.id === record.caseId)
    if (!def) throw new Error(`stored record for unknown case ${record.caseId}`)
    const sources = def.corpus === 'controlled' ? controlled : hono
    const parsed = record.attempt.ok ? parseAnswer(record.attempt.content) : null
    const repaired = parsed !== null && !isStrictJson(record.attempt.content)
    return {
      ...record,
      parsed,
      repaired,
      parseError: record.attempt.ok && !parsed ? 'answer is not a JSON object with affected/citations' : null,
      score: parsed ? score(sources, gold[def.id] ?? [], parsed, def.requiredPaths) : null,
    }
  })

  const plan = records
    .map((r) => ({ caseId: r.caseId, arm: r.arm, repeat: r.repeat, topK: r.topK }))
    .sort((a, b) => (a.caseId < b.caseId ? -1 : a.caseId > b.caseId ? 1 : a.repeat - b.repeat || (a.arm < b.arm ? -1 : 1)))

  // The manifest records one scalar top-k per run invocation; a plan can hold both a
  // primary and a sensitivity budget, so record both rather than whichever invocation
  // happened to run last.
  const retrievalKs = plan.filter((p) => p.topK > 0).map((p) => p.topK)
  const counts = new Map<number, number>()
  for (const k of retrievalKs) counts.set(k, (counts.get(k) ?? 0) + 1)
  const primaryK = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? manifest.retrieval.topK
  const sensitivityK = retrievalKs.length > 0 ? Math.max(...retrievalKs) : undefined

  const nextManifest: Manifest = {
    ...manifest,
    cases,
    gold,
    plan,
    retrieval: {
      ...manifest.retrieval,
      topK: primaryK,
      ...(sensitivityK !== undefined && sensitivityK !== primaryK ? { sensitivityTopK: sensitivityK } : {}),
    },
    rescoredAt: new Date().toISOString(),
  }

  const results: Results = {
    manifestGeneratedAt: nextManifest.generatedAt,
    records,
    summary: summarise(records, cases),
  }

  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(nextManifest, null, 2)}\n`)
  writeFileSync(join(outDir, 'results.json'), `${JSON.stringify(results, null, 2)}\n`)

  for (const row of results.summary) {
    console.log(
      `${row.caseId.padEnd(3)} ${row.arm.padEnd(9)} k${row.topK} n=${row.runs} recall=${row.recall} precision=${row.precision} evidence=${row.evidenceComplete} citation=${row.citationValidRate}`,
    )
  }
  console.log(`\nre-scored ${records.length} stored responses; plan recorded from the runs that produced them`)
}

if (import.meta.main) main()
