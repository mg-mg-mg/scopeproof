/**
 * Gold verification CLI.
 *
 * `bun run verify` resolves every gold entry against the frozen corpora and exits
 * non-zero if an anchor moved, disappeared or became ambiguous. Run it before a
 * bench: a benchmark whose ground truth shifted is worse than no benchmark.
 */

import { readFileSync } from 'node:fs'
import { loadCorpus } from './corpus.ts'
import { resolveCase } from './score.ts'
import type { CaseDef } from './types.ts'

const { cases } = JSON.parse(readFileSync('fixtures/cases.json', 'utf8')) as { cases: CaseDef[] }

let failed = 0
for (const corpusId of ['controlled', 'hono'] as const) {
  const selected = cases.filter((c) => c.corpus === corpusId)
  if (selected.length === 0) continue
  let sources
  try {
    sources = loadCorpus(corpusId)
  } catch (error) {
    console.log(`${corpusId}: NOT READY — ${(error as Error).message.split('\n')[0]}`)
    failed++
    continue
  }
  console.log(`\n${corpusId}: ${sources.length} files, ${sources.reduce((sum, s) => sum + s.text.length, 0)} chars`)
  for (const def of selected) {
    try {
      const gold = resolveCase(sources, def)
      const requiredMissing = def.requiredPaths.filter((path) => !sources.some((s) => s.path === path))
      if (requiredMissing.length > 0) {
        console.log(`  ${def.id}: FAIL required paths missing from corpus: ${requiredMissing.join(', ')}`)
        failed++
        continue
      }
      console.log(`  ${def.id}: ok (${gold.length} gold lines)`)
      for (const item of gold) console.log(`      ${item.path}:${item.line}  ${item.role}`)
    } catch (error) {
      console.log(`  ${def.id}: FAIL ${(error as Error).message}`)
      failed++
    }
  }
}

if (failed > 0) {
  console.error(`\n${failed} check(s) failed`)
  process.exit(1)
}
console.log('\nall gold anchors verified')
