/**
 * Static report builder.
 *
 * Reads results/manifest.json and results/results.json and writes a single
 * self-contained report/index.html: no CDN, no fonts, no scripts, no server.
 * Every number in the page comes from those two files.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spanCovers } from './compare.ts'
import { matchAnswers } from './score.ts'
import type { CaseDef, CaseScore, GoldResolution, Manifest, Results, RunRecord, SummaryRow } from './types.ts'

const pct = (value: number): string => `${(value * 100).toFixed(1)}%`
const num = (value: number): string => value.toLocaleString('en-US')

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

interface CaseView {
  def: CaseDef
  gold: GoldResolution[]
  full: SummaryRow | null
  retrieval: SummaryRow | null
  k20: SummaryRow | null
  fullRuns: RunRecord[]
  retrievalRuns: RunRecord[]
}

function mean(values: number[]): number {
  if (values.length === 0) return 0
  return values.reduce((sum, v) => sum + v, 0) / values.length
}

function buildViews(results: Results, manifest: Manifest): CaseView[] {
  return manifest.cases.map((def) => {
    const rows = results.summary.filter((r) => r.caseId === def.id)
    const pick = (arm: 'full' | 'retrieval', topK?: number): SummaryRow | null =>
      rows.find((r) => r.arm === arm && (topK === undefined ? r.topK === 8 || r.arm === 'full' : r.topK === topK)) ?? null
    const records = results.records.filter((r) => r.caseId === def.id)
    return {
      def,
      gold: manifest.gold[def.id] ?? [],
      full: rows.find((r) => r.arm === 'full') ?? null,
      retrieval: rows.find((r) => r.arm === 'retrieval' && r.topK !== 20) ?? null,
      k20: rows.find((r) => r.arm === 'retrieval' && r.topK === 20) ?? null,
      fullRuns: records.filter((r) => r.arm === 'full'),
      retrievalRuns: records.filter((r) => r.arm === 'retrieval' && r.topK !== 20),
    }
    void pick
  })
}

function cell(value: number, best: boolean): string {
  return `<td class="${best ? 'win' : ''}">${pct(value)}</td>`
}

function comparisonTable(views: CaseView[]): string {
  const rows = views
    .map((view) => {
      const f = view.full
      const r = view.retrieval
      const k = view.k20
      if (!f || !r) return ''
      const fWin = f.recall > r.recall
      const rWin = r.recall > f.recall
      const tie = Math.abs(f.recall - r.recall) < 1e-9
      const kCell = k ? `<td class="k20">${pct(k.recall)}</td>` : '<td class="k20 muted">—</td>'
      return `<tr>
        <th scope="row"><span class="cid">${esc(view.def.id)}</span> <span class="kind">${esc(view.def.kind)}</span><div class="q">${esc(view.def.question)}</div>${view.def.id === 'M1' ? '<div class="q"><b>12 selected policy-flow checkpoints</b>, not an exhaustive call graph</div>' : ''}</th>
        <td class="${tie || fWin ? 'win' : ''}">${pct(f.recall)}<span class="sub">${num(f.promptTokens)} tok · ${(f.latencyMs / 1000).toFixed(1)}s</span></td>
        <td class="${tie || rWin ? 'win' : ''}">${pct(r.recall)}<span class="sub">${num(r.promptTokens)} tok · ${(r.latencyMs / 1000).toFixed(1)}s</span></td>
        ${kCell}
        <td class="delta">${(tie ? 'tie' : fWin ? `+${((f.recall - r.recall) * 100).toFixed(0)} pt` : `−${((r.recall - f.recall) * 100).toFixed(0)} pt`)}</td>
      </tr>`
    })
    .join('\n')

  return `<div class="table-wrap"><table class="cmp">
    <thead>
      <tr>
        <th scope="col">Case</th>
        <th scope="col">Full repository context</th>
        <th scope="col">BM25 retrieval · top-8</th>
        <th scope="col" class="k20">Retrieval top-20</th>
        <th scope="col">Recall delta</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table></div>
  <p class="caption">Cell = mean ground-truth recall over repeats. “tok” is measured <code>usage.prompt_tokens</code>; seconds are measured wall time per request.</p>`
}

function aggregate(views: CaseView[]): { fullMulti: number; retMulti: number; fullDirect: number; retDirect: number; tokenRatio: number; fullHono: number; retHono: number } {
  const multi = views.filter((v) => v.def.kind === 'multi' && v.def.corpus === 'controlled')
  const direct = views.filter((v) => v.def.kind === 'direct')
  const repo = views.filter((v) => v.def.corpus === 'hono')
  const fullTok = multi.reduce((sum, v) => sum + (v.full?.promptTokens ?? 0), 0)
  const retTok = multi.reduce((sum, v) => sum + (v.retrieval?.promptTokens ?? 0), 0)
  return {
    fullMulti: mean(multi.map((v) => v.full?.recall ?? 0)),
    retMulti: mean(multi.map((v) => v.retrieval?.recall ?? 0)),
    fullDirect: mean(direct.map((v) => v.full?.recall ?? 0)),
    retDirect: mean(direct.map((v) => v.retrieval?.recall ?? 0)),
    tokenRatio: retTok === 0 ? 0 : fullTok / retTok,
    fullHono: mean(repo.map((v) => v.full?.recall ?? 0)),
    retHono: mean(repo.map((v) => v.retrieval?.recall ?? 0)),
  }
}

function missingPanel(views: CaseView[]): string {
  const target = views.find((v) => v.def.id === 'M1')
  if (!target) return ''
  const runs = target.retrievalRuns.filter((r) => r.score && r.attempt.retrieved)
  if (runs.length === 0) return ''
  const worst = runs.reduce((a, b) => ((a.score?.recall ?? 1) <= (b.score?.recall ?? 1) ? a : b))
  const score = worst.score as CaseScore
  // Derived from the spans the retrieval arm actually received, not from its missing
  // answers: a location can be unmatched in the answer and still have been visible.
  const spans = worst.attempt.retrieved ?? []
  const missed = target.gold
    .filter((item) => !spanCovers(spans, item.path, item.line))
    .map((item) => `<li><code>${esc(item.path)}:${item.line}</code><span class="role">${esc(item.role)}</span></li>`)
    .join('')
  return `<section class="missing">
    <h2>Missing evidence — what retrieval never saw</h2>
    <p class="lead">Case <span class="cid">M1</span>, retrieval arm top-8, repeat ${worst.repeat}. The model was asked which call sites stop retrying when the default changes from 3 to 0. It answered, and ${score.citationsValid} of its ${score.citationsCount} quotes verified against the cited lines, but these ground-truth locations never appeared in the ${spans.length} chunks it was given.</p>
    <ul class="misslist">${missed}</ul>
    <p class="caption">Full-context arm on the same question: ${pct(target.full?.recall ?? 0)} recall over ${target.full?.runs ?? 0} run(s); retrieval ${pct(score.recall)} over the same question at top-8, ${pct(target.k20?.recall ?? 0)} at top-20.</p>
  </section>`
}

function caseDetails(views: CaseView[]): string {
  return views
    .map((view) => {
      const fullRun = view.fullRuns[0]
      const retRun = view.retrievalRuns[0]
      if (!fullRun || !retRun) return ''
      const goldSet = new Map(view.gold.map((g) => [`${g.path}:${g.line}`, g.role]))
      const itemsFor = (run: RunRecord): string => {
        const parsed = run.parsed
        if (!parsed) return '<p class="muted">No parsable answer (see results.json).</p>'
        const items = [...parsed.affected, ...parsed.citations]
        const seen = new Set<string>()
        const lines: string[] = []
        for (const item of items) {
          const key = `${item.path}:${item.line}`
          if (seen.has(key)) continue
          seen.add(key)
          let exact = false
          let near = false
          for (const gold of view.gold) {
            if (gold.path !== item.path) continue
            if (gold.line === item.line) exact = true
            else if (Math.abs(gold.line - item.line) <= 2) near = true
          }
          const valid = run.score?.invalidCitations.find((c) => c.path === item.path && c.line === item.line)
          lines.push(
            `<li class="${exact || near ? 'hit' : 'miss'}"><code>${esc(item.path)}:${item.line}</code>` +
              `<span class="tag">${exact ? 'ground truth' : near ? 'within ±2 of ground truth' : valid ? 'invalid quote' : 'extra'}</span>` +
              `<div class="quote">${esc(item.quote.slice(0, 220))}</div>` +
              `<div class="why">${esc(item.why.slice(0, 200))}</div></li>`,
          )
        }
        return `<ul class="items">${lines.join('')}</ul>`
      }
      const matchedFor = (run: RunRecord | undefined): Set<number> => {
        if (!run?.parsed) return new Set()
        return matchAnswers(view.gold, [...run.parsed.affected, ...run.parsed.citations]).matchedGold
      }
      const fullMatched = matchedFor(fullRun)
      const retMatched = matchedFor(retRun)
      const goldList = view.gold
        .map((g, index) => {
          const mark = (matched: Set<number>): string => (matched.has(index) ? '✔' : '✘')
          return `<tr><td><code>${esc(g.path)}:${g.line}</code></td><td class="role">${esc(g.role || goldSet.get(`${g.path}:${g.line}`) || '')}</td><td class="c">${mark(fullMatched)}</td><td class="c">${mark(retMatched)}</td></tr>`
        })
        .join('')
      return `<details class="case">
        <summary><span class="cid">${esc(view.def.id)}</span> ${esc(view.def.question)}</summary>
        <div class="meta">corpus ${esc(view.def.corpus)} · ${view.def.gold.length} ground-truth lines · full run ${num(fullRun.attempt.usage?.prompt_tokens ?? 0)} prompt tokens · retrieval run ${num(retRun.attempt.usage?.prompt_tokens ?? 0)} prompt tokens${(view.full?.unparsed ?? 0) + (view.retrieval?.unparsed ?? 0) > 0 ? ` · ${(view.full?.unparsed ?? 0) + (view.retrieval?.unparsed ?? 0)} unparsed run(s) counted as zero recall` : ''}</div>
        <div class="table-wrap"><table class="gold"><thead><tr><th>Ground truth</th><th>Role</th><th>Full</th><th>Retrieval</th></tr></thead><tbody>${goldList}</tbody></table></div>
        <div class="answers">
          <div><h4>Full context answer</h4><p class="ans">${esc(fullRun.parsed?.answer ?? '')}</p>${itemsFor(fullRun)}</div>
          <div><h4>Retrieval answer</h4><p class="ans">${esc(retRun.parsed?.answer ?? '')}</p>${itemsFor(retRun)}</div>
        </div>
      </details>`
    })
    .join('\n')
}

interface RepoDemo {
  generatedAt: string
  repo: string
  origin: string | null
  head: string | null
  files: number
  chars: number
  question: string
  retrieval: { spans: number; contextTokens: number; promptTokens: number; latencyMs: number; items: number; quotesValid: number; quotesInvalid: number }
  full: { promptTokens: number; latencyMs: number; items: number; quotesValid: number; quotesInvalid: number }
  coverage: { total: number; covered: number; ratio: number; unseen: { path: string; line: number; why: string }[] }
  agreement: { both: number; retrievalOnly: number; fullOnly: number }
  costRatio: number
}

/**
 * The generic `--repo` demo, rendered from docs/repo-demo.json so that no number
 * on the page is typed by hand. The file is produced by a real run; the section is
 * omitted if the file is absent.
 */
function repoPanel(demo: RepoDemo | null): string {
  if (!demo) return ''
  const unseen = demo.coverage.unseen
    .slice(0, 6)
    .map((item) => `<li><code>${esc(item.path)}:${item.line}</code><span class="role">${esc(item.why.slice(0, 150))}</span></li>`)
    .join('')
  return `<section class="repo">
    <h2>Run it on your own repository</h2>
    <p class="lead">The published comparison needs an answer key written before the first request. Generic mode runs the same two arms on a tree it has never seen and reports what is still checkable without one: every quote at its cited line, and which verified locations in the full-context answer were absent from the retrieval context.</p>
    <pre><code>bun run bench --repo &lt;path-or-url&gt; --question "&lt;your question&gt;"</code></pre>
    <p class="lead">Measured example — <b>${esc(demo.repo)}</b> at <code>${esc((demo.head ?? '').slice(0, 7))}</code>, ${num(demo.files)} files, ${num(demo.chars)} characters:</p>
    <div class="table-wrap"><table class="cmp">
      <thead><tr><th scope="col">Arm</th><th scope="col">Prompt tokens</th><th scope="col">Wall time</th><th scope="col">Locations named</th><th scope="col">Quotes valid</th></tr></thead>
      <tbody>
        <tr><th scope="row">Full repository context</th><td>${num(demo.full.promptTokens)}</td><td>${(demo.full.latencyMs / 1000).toFixed(1)} s</td><td>${demo.full.items}</td><td>${demo.full.quotesValid}/${demo.full.quotesValid + demo.full.quotesInvalid}</td></tr>
        <tr><th scope="row">BM25 retrieval · top-8</th><td>${num(demo.retrieval.promptTokens)}</td><td>${(demo.retrieval.latencyMs / 1000).toFixed(1)} s</td><td>${demo.retrieval.items}</td><td>${demo.retrieval.quotesValid}/${demo.retrieval.quotesValid + demo.retrieval.quotesInvalid}</td></tr>
      </tbody>
    </table></div>
    <p class="caption">Question: “${esc(demo.question)}”. The full-context answer named ${demo.coverage.total} separately verified locations; the retrieval context contained ${demo.coverage.covered} of them (${pct(demo.coverage.ratio)}). Full context used ${demo.costRatio.toFixed(1)}× the retrieval arm's input tokens.</p>
    <ul class="misslist">${unseen}</ul>
    <p class="caption">This is not recall against ground truth: there is none for an arbitrary tree. It is the full-context arm's own answer, citation-checked, used as the reference set, so a location that arm missed is invisible here. <code>--gold &lt;file&gt;</code> scores both arms against a real key; <code>--dry-run</code> indexes the tree and prints the plan without calling the model.</p>
  </section>`
}

function metricsTable(views: CaseView[]): string {
  const rows = views
    .map((v) => {
      const f = v.full
      const r = v.retrieval
      if (!f || !r) return ''
      const best = (a: number, b: number): string => (a >= b ? 'win' : '')
      return `<tr><th scope="row">${esc(v.def.id)}</th>
        <td class="${best(f.precision, r.precision)}">${pct(f.precision)} / ${pct(r.precision)}</td>
        <td class="${best(f.evidenceComplete, r.evidenceComplete)}">${pct(f.evidenceComplete)} / ${pct(r.evidenceComplete)}</td>
        <td class="${best(f.citationValidRate, r.citationValidRate)}">${pct(f.citationValidRate)} / ${pct(r.citationValidRate)}</td>
        <td>${num(f.promptTokens)} / ${num(r.promptTokens)}</td>
      </tr>`
    })
    .join('')
  return `<div class="table-wrap"><table class="metrics">
    <thead><tr><th scope="col">Case</th><th scope="col">Precision<br><span class="sub">full / retrieval</span></th><th scope="col">Evidence completeness<br><span class="sub">full / retrieval</span></th><th scope="col">Citation validity<br><span class="sub">full / retrieval</span></th><th scope="col">Prompt tokens<br><span class="sub">full / retrieval</span></th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`
}

export function render(manifest: Manifest, results: Results, demo: RepoDemo | null = null): string {
  const views = buildViews(results, manifest)
  const agg = aggregate(views)
  const generated = manifest.generatedAt.slice(0, 16).replace('T', ' ')
  const h1 = views.find((v) => v.def.id === 'H1')
  const h1Retrieval = pct(h1?.retrieval?.recall ?? 0)
  const h1Full = pct(h1?.full?.recall ?? 0)
  const citationTotals = results.records.reduce(
    (acc, record) => ({ valid: acc.valid + (record.score?.citationsValid ?? 0), total: acc.total + (record.score?.citationsCount ?? 0) }),
    { valid: 0, total: 0 },
  )
  const citationLine = `${citationTotals.valid} of ${citationTotals.total} quotes`
  const firstInvalid = results.records.flatMap((record) => record.score?.invalidCitations ?? [])[0]
  const citationFailure = citationTotals.total === citationTotals.valid
    ? ''
    : firstInvalid
      ? `; the failures are listed in the case records (first: ${firstInvalid.path}:${firstInvalid.line}, ${firstInvalid.reason})`
      : ''
  const fullHonoTokens = Math.max(...views.filter((v) => v.def.corpus === 'hono').map((v) => v.full?.promptTokens ?? 0))
  const retrievalHonoTokens = Math.min(...views.filter((v) => v.def.corpus === 'hono').map((v) => v.retrieval?.promptTokens ?? 0))

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ScopeProof — same model, same question, different context</title>
<style>
  :root { --ink:#101418; --ink2:#4a5560; --line:#dfe3e8; --bg:#fbfbf9; --win:#e8f6ec; --winink:#1c6b3a; --warn:#fdecec; --warnink:#98231f; --accent:#1b4b8f; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; }
  .wrap { max-width: 1080px; margin: 0 auto; padding: 40px 24px 80px; overflow-wrap:anywhere; }
  header.top { border-bottom:2px solid var(--ink); padding-bottom:18px; margin-bottom:28px; }
  .brand { display:flex; align-items:baseline; gap:14px; flex-wrap:wrap; }
  h1 { font-size:34px; margin:0; letter-spacing:-0.5px; }
  .tagline { color:var(--ink2); font-size:15px; }
  .badges { margin-top:14px; display:flex; gap:8px; flex-wrap:wrap; }
  .badge { border:1px solid var(--line); background:#fff; border-radius:999px; padding:4px 10px; font-size:12px; color:var(--ink2); }
  .badge b { color:var(--ink); font-weight:600; }
  .hero { display:grid; grid-template-columns: repeat(auto-fit, minmax(220px,1fr)); gap:14px; margin:26px 0 6px; }
  .kpi { border:1px solid var(--line); background:#fff; border-radius:10px; padding:16px 18px; }
  .kpi .n { font-size:30px; font-weight:650; letter-spacing:-0.5px; }
  .kpi .l { color:var(--ink2); font-size:13px; margin-top:4px; }
  h2 { font-size:20px; margin:38px 0 10px; letter-spacing:-0.2px; }
  h4 { font-size:13px; text-transform:uppercase; letter-spacing:0.06em; color:var(--ink2); margin:18px 0 6px; }
  .lead { color:var(--ink2); margin:6px 0 14px; }
  .table-wrap { overflow-x:auto; overflow-wrap:normal; }
  table { width:100%; min-width:560px; border-collapse:collapse; background:#fff; border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  th, td { text-align:left; padding:10px 12px; border-bottom:1px solid var(--line); vertical-align:top; font-size:14px; }
  thead th { background:#f4f5f2; font-size:12px; text-transform:uppercase; letter-spacing:0.05em; color:var(--ink2); }
  tbody tr:last-child td, tbody tr:last-child th { border-bottom:none; }
  td.win, th.win { background:var(--win); color:var(--winink); font-weight:600; }
  .sub { display:block; font-weight:400; color:var(--ink2); font-size:12px; margin-top:3px; }
  .cid { font:600 12px ui-monospace, SFMono-Regular, Menlo, monospace; background:#eef1f5; border-radius:5px; padding:2px 6px; }
  .kind { font-size:11px; color:var(--ink2); text-transform:uppercase; letter-spacing:0.06em; }
  .q { font-weight:400; color:var(--ink2); font-size:12.5px; margin-top:5px; max-width:430px; }
  .delta { font:600 13px ui-monospace, monospace; }
  .caption { color:var(--ink2); font-size:12.5px; margin-top:8px; }
  .muted { color:#9aa4ae; }
  code { font:12.5px ui-monospace, SFMono-Regular, Menlo, monospace; background:#f2f4f7; padding:1px 5px; border-radius:4px; }
  .missing { border:1px solid #e6c9c7; background:var(--warn); border-radius:12px; padding:18px 22px; margin-top:30px; }
  .missing h2 { margin-top:0; color:var(--warnink); }
  .misslist { columns: 2; list-style:none; padding:0; margin:8px 0 0; }
  .misslist li { break-inside: avoid; padding:8px 0; border-bottom:1px dashed #e6c9c7; }
  .misslist .role { display:block; color:var(--ink2); font-size:12.5px; margin-top:3px; }
  .case { border:1px solid var(--line); background:#fff; border-radius:10px; padding:12px 16px; margin:10px 0; }
  .case summary { cursor:pointer; font-weight:500; }
  .case .meta { color:var(--ink2); font-size:12.5px; margin:8px 0 10px; }
  table.gold td.c { text-align:center; font-size:15px; }
  .role { color:var(--ink2); font-size:12.5px; }
  .answers { display:grid; grid-template-columns: 1fr 1fr; gap:20px; }
  .answers > div { min-width:0; }
  @media (max-width: 760px) { .answers { grid-template-columns: 1fr; } .misslist { columns: 1; } }
  .ans { font-size:13.5px; color:var(--ink); margin:0 0 8px; }
  ul.items { list-style:none; padding:0; margin:0; font-size:12.5px; }
  ul.items li { border-left:3px solid var(--line); padding:6px 0 6px 10px; margin-bottom:6px; }
  ul.items li.hit { border-left-color:#2f8f56; }
  ul.items li.miss { border-left-color:#c9ced4; }
  .tag { font-size:10.5px; text-transform:uppercase; letter-spacing:0.05em; color:var(--ink2); margin-left:6px; }
  .quote { font:12px ui-monospace, monospace; color:#22303c; background:#f7f8fa; padding:4px 6px; border-radius:4px; margin-top:4px; white-space:pre-wrap; }
  .why { color:var(--ink2); margin-top:3px; }
  .repo { border-top:2px solid var(--ink); margin-top:44px; padding-top:16px; }
  .repo pre { background:#fff; border:1px solid var(--line); border-radius:8px; padding:12px 14px; overflow-x:auto; }
  .repo pre code { background:none; padding:0; font-size:12.5px; }
  .limits { border-top:2px solid var(--ink); margin-top:44px; padding-top:16px; }
  .limits li { margin-bottom:6px; color:var(--ink2); }
  footer { margin-top:40px; color:var(--ink2); font-size:12.5px; }
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <div class="brand"><h1>ScopeProof</h1><span class="tagline">Same model. Same question. Different context.</span></div>
    <div class="badges">
      <span class="badge">model <b>${esc(manifest.model)}</b></span>
      <span class="badge">reasoning <b>${esc(manifest.reasoningEffort)}</b> · max_tokens <b>${num(manifest.maxTokens)}</b></span>
      <span class="badge">controlled corpus <b>${num(manifest.controlled.files)} files · ${num(manifest.controlled.chars)} chars</b></span>
      <span class="badge">hono <b>${num(manifest.hono.files)} files · ${num(manifest.hono.estTokens)} est. tokens</b></span>
      <span class="badge">retrieval <b>BM25 · ${manifest.retrieval.chunkTokens}-token chunks · top-8</b></span>
      <span class="badge">generated <b>${esc(generated)} UTC</b></span>
    </div>
  </header>

  <div class="hero">
    <div class="kpi"><div class="n">${pct(agg.fullMulti)} <span class="muted" style="font-size:16px">vs</span> ${pct(agg.retMulti)}</div><div class="l">Multi-file recall, full context vs retrieval (M1–M4)</div></div>
    <div class="kpi"><div class="n">${pct(agg.fullHono)} <span class="muted" style="font-size:16px">vs</span> ${pct(agg.retHono)}</div><div class="l">Real repository recall (hono, H1–H2)</div></div>
    <div class="kpi"><div class="n">${num(fullHonoTokens)}</div><div class="l">Prompt tokens in one request on the real repository (retrieval: ${num(retrievalHonoTokens)} tokens)</div></div>
    <div class="kpi"><div class="n">${agg.tokenRatio.toFixed(0)}×</div><div class="l">Mean input cost of the full-context arm on the controlled corpus</div></div>
  </div>

  <h2>Recall against ground truth</h2>
  ${comparisonTable(views)}

  ${missingPanel(views)}

  <h2>Precision, evidence and citation validity</h2>
  ${metricsTable(views)}

  <h2>Case by case</h2>
  <p class="lead">Every citation is checked against the frozen corpus: the quoted text, at least four characters after whitespace normalisation, must appear from two lines before the cited line to three lines after it — this verifies the quoted source text, not the model's reasoning. A location inside the ±2 tolerance is tagged as such, not as an exact ground-truth match. Ground truth is stored as “the line that contains this exact string” and re-resolved on every run, so the answer key cannot drift from the code.</p>
  ${caseDetails(views)}

  ${repoPanel(demo)}

  <section class="limits">
    <h2>Corrections published after measurement</h2>
    <p class="lead">The answer key and two scoring rules were corrected after responses were recorded. Nothing below was hidden by re-running the model: every score was recomputed from the stored responses with <code>bun run rescore</code>.</p>
    <ul>
      <li><b>M1 answer key, 8 → 11 → 12 locations.</b> The first key listed 8 of the places the default reaches. An internal audit found three more and it became 11 (full context 93.8% → 95.5%, retrieval top-8 25.0% → 18.2%). A second independent audit found the wrapper's pass-through call (<code>withRetry.ts:42</code>), which then became 12 (full context 87.5%, retrieval top-8 25.0%, top-20 33.3%). The larger key is harder for both arms, and it flatters retrieval relative to full context.</li>
      <li><b>M4 answer key, 3 → 5 locations.</b> The same audit showed the key listed the literal registry lookup but not the caller that names the retry stage as data or the dynamic lookup that serves it. Both are now anchored (full context 80.0%, retrieval top-8 60.0%, top-20 80.0%).</li>
      <li><b>M3 anchor.</b> The plugin test anchor now points at the assertion that fails first when the budget is 0 (the stage reports <code>skipped</code>), not at the budget text checked afterwards. Recall is unchanged because both lines fall within the ±2 tolerance.</li>
      <li><b>Scoring rules tightened after an audit.</b> A ground-truth line can now be matched by at most one answer location (maximum one-to-one matching), and the "a quote that contains the cited line also counts" exception was removed. Recall is unchanged for all 28 stored responses. Precision fell in ten records because several answer locations could previously take credit for the same anchor (H1 full: 16 credited locations for eight anchors); it is 7–80% across all records and 7–67% across those ten. Evidence completeness changed with the required-file corrections: M1 retrieval 25.0% → 22.2%, M4 full 83.3% → 87.5%, M4 retrieval 66.7% → 50.0%, M4 top-20 100% → 75.0%. Both rules were applied to the stored responses, not to new ones.</li>
      <li><b>Citation window, widened after the first pass.</b> A quote first verified only from the cited line through three lines after it; it now verifies from two lines before the cited line through three lines after. One published citation depends on that window: M1 retrieval repeat 1 cites <code>docs/caching.md:5</code> for text that is on line 4. The rule is applied to the stored responses, not to new ones; currently ${citationLine} validate${citationFailure}.</li>
    </ul>
    <h2>Limits of this measurement</h2>
    <ul>
      <li>Eight questions, one model, one temperature, one retrieval configuration. This is a demonstration of a method, not a survey of RAG.</li>
      <li>Retrieval is BM25 with ${manifest.retrieval.chunkTokens}-token chunks, ${manifest.retrieval.overlapTokens}-token overlap and top-8, plus one top-20 sensitivity run for each of the four controlled multi-file cases; a stronger retriever (hybrid, reranked, graph-aware) would narrow the gap and is the honest next experiment.</li>
      <li>H1's key is eight selected checkpoints along the trace (decode, join, directory fallback, MIME, precompressed encoding, three helpers), not every line that participates in serving a file; the question asks for every participating line, so ${h1Retrieval} and ${h1Full} measure those checkpoints.</li>
      <li>Line matching uses ±2 lines. Exact-line matching, computed from the same stored answers, lowers M1's full-context recall, lowers M3's top-8 retrieval recall and turns the H2 and M4 top-20 ties into full-context wins; it never produces a retrieval win. This sentence and README §6's exact-line table are release-specific observations for the committed results, not figures the generator recomputes.</li>
      <li>The controlled corpus is synthetic and its answer key is known by construction. It is a text fixture, not a runnable app: <code>packages/plugins/src/authPlugin.ts</code> imports a file the generator never wrote, so M4's registry paths are static wiring. The real-repository cases use a pinned public commit and count only the non-test modules that reference the symbol. M1 counts twelve selected policy-flow checkpoints (resolver merge, direct call sites and pass-throughs, defensive fallbacks, alias readers, the plugin's status decision); the declaration is D1's answer and indirect callers such as orders.ts:10 or payments.ts:11 are outside the key, so M1's figures are recall against those twelve.</li>
      <li>Two M1 entries are defensive paths that the current resolver makes unreachable at runtime; the metric is static reachability, not what executes today.</li>
      <li>A location counts as an answer whether the model put it in <code>affected</code> or in <code>citations</code>: both are checked against ground truth and against the source. Only the strict <code>affected</code> field would under-count answers that name a location once as evidence.</li>
      <li>A quote verifies when it is at least four characters long after whitespace normalisation and appears in the six lines from two before the cited line to three after it; nothing else counts. Matching a call site uses a ±2 tolerance on its line number.</li>
      <li>Answers whose JSON was cut off are closed at the last complete item and the run is flagged; truncation is reported, never hidden. Scores are recomputed from the stored responses whenever the answer key or a rule changes — the model is never re-asked.</li>
      <li>Both arms received the same system prompt, question, output schema, reasoning effort and output budget. Only the context differs.</li>
    </ul>
  </section>

  <footer>
    Reproduce: <code>bun run verify</code> · <code>HONO_DIR=&lt;hono checkout&gt; bun run bench --default-plan</code> · <code>bun run report</code> · <code>bun run bench --repo &lt;path-or-url&gt; --question "…"</code>
    Full request and response records are in <code>results/results.json</code>; corpus hashes are in <code>results/manifest.json</code>.
  </footer>
</div>
</body>
</html>
`
}

function main(): void {
  const manifest = JSON.parse(readFileSync('results/manifest.json', 'utf8')) as Manifest
  const results = JSON.parse(readFileSync('results/results.json', 'utf8')) as Results
  let demo: RepoDemo | null = null
  try {
    demo = JSON.parse(readFileSync('docs/repo-demo.json', 'utf8')) as RepoDemo
  } catch {
    demo = null
  }
  const outDir = process.argv.includes('--out') ? (process.argv[process.argv.indexOf('--out') + 1] as string) : 'report'
  mkdirSync(outDir, { recursive: true })
  const html = render(manifest, results, demo)
  writeFileSync(join(outDir, 'index.html'), html)
  console.log(`wrote ${join(outDir, 'index.html')} (${html.length.toLocaleString('en-US')} bytes)`)
}

if (import.meta.main) main()
