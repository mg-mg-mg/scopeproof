# ScopeProof

**Same model. Same question. Different context.**

You are about to change one default. Which callers will silently break?

ScopeProof answers that question twice — once with a chunk-retrieval prompt, once with the
whole repository in a single request — and then checks both answers against ground truth and
against the source itself. It is a measuring instrument, not a RAG replacement: it tells you
where a retriever's context is enough and where it is not.

Built for **The Contextmaxxing Competition** with **SubQ Savant** (`subq-savant-1.4`,
`https://api.subq.ai/v1/chat/completions`).

---

## 1. The result (measured, not claimed)

Eight questions, one model, one system prompt, one output schema, one output budget. The only
difference between the two runs is the context: top-8 BM25 chunks, or every file of the frozen,
extension-filtered corpus in one request.

| Case | Kind | Full context recall | Retrieval recall (top-8) | Retrieval recall (top-20) |
|---|---|---:|---:|---:|
| D1 — where is the compiled retry default declared | direct | **100%** | **100%** | — |
| D2 — what the policy doc states | direct | **100%** | **100%** | — |
| M1 — which call sites stop retrying if the default becomes 0 | multi-file | **87.5%** | 25.0% | 33.3% |
| M2 — which modules read the value through a compatibility alias | multi-file | **100%** | **100%** | **100%** |
| M3 — which tests fail and on which assertion | multi-file | **100%** | 90.0% | **100%** |
| M4 — which paths reach the plugin through a registry | multi-file | **80.0%** | 60.0% | **80.0%** |
| H1 — eight checkpoints of a `serveStatic` trace (hono) | real repo | **100%** | 62.5% | — |
| H2 — impact set of `COMPRESSIBLE_CONTENT_TYPE_REGEX` (hono) | real repo | **100%** | **100%** | — |

What the numbers say, including the parts that do not flatter the headline:

- **Cross-package inheritance is where retrieval breaks.** In M1 the retry default reaches
  twelve scored checkpoints across seven packages, two of them through a compatibility alias and
  one through a plugin registry. They are a selected policy-flow set, not an exhaustive call graph:
  indirect callers of a helper that retries with the default (`orders.ts:10`, `payments.ts:11`) are
  outside the key, which is why the figures are recall against the twelve, not against every
  operation that stops retrying. At top-8 the retriever saw 3 of the 12 and never
  saw 9; at top-20, with 2.1× the context, only 5 of the 12 were in the retrieved context at
  all (4 were answered). Full context found 10.5 of 12 on average (one run 11/12, one 10/12).
  The key counts the policy-flow set — resolver merge, call sites and pass-throughs, defensive
  fallbacks, alias readers and the plugin's status decision — not only call sites; the
  declaration itself is D1's answer. That definition is in `fixtures/cases.json`.
- **Retrieval is not a straw man.** It matched full context on both direct lookups, on the
  alias question and on the real-repository symbol question, and it ties full context at
  top-20 on M4. It needs **17× less input** on the controlled corpus (2.0k vs 33.6k prompt
  tokens per question) and **146× less** on the real repository (5.9k vs 863k per question;
  H1 alone is 166×).
- **Precision is modest for both arms** (7–80%). Both models over-cite, and the arm that sees
  more code names more locations. That is reported rather than hidden: see the precision column
  in the [report](report/index.html).
- **One request, 863,188 prompt tokens.** The hono runs put 385 files (2.48M characters) in a
  single request with no chunking, no index, no map-reduce, and answered in 15.9 s and 130.9 s.
- **Where the methods tie, cost decides.** For single-file lookups, retrieval is the right tool
  and ScopeProof says so.

![Recall against ground truth](docs/screenshots/01-recall-table.png)

![Missing evidence — what retrieval never saw](docs/screenshots/02-missing-evidence.png)

![Ground truth checked per arm](docs/screenshots/03-ground-truth-per-arm.png)

Full per-request records: [`results/results.json`](results/results.json). Report:
[`report/index.html`](report/index.html) — static, no server needed
([live copy](https://mg-mg-mg.github.io/scopeproof/)).

---

## 2. How it works

```
scopeproof/
├── src/corpus.ts     frozen corpus loading + serialisation with original line numbers
├── src/retrieve.ts   BM25 (800-token chunks, 100-token overlap) — the comparison arm
├── src/run.ts        bench CLI: identical prompts except the context, records raw responses
├── src/repo.ts       generic --repo loading: local tree or fresh clone, caps recorded
├── src/compare.ts    generic --repo mode: two arms on any repository, no stored answer key
├── src/score.ts      ground-truth resolution, answer parsing/repair, recall/precision/citation checks
├── src/report.ts     static HTML report from results.json + manifest.json
├── src/verify.ts     resolves every ground-truth anchor against the frozen corpus
├── fixtures/         controlled corpus (generated, locked by sha256) + cases.json
├── results/          manifest.json, results.json (raw model output + usage + scores)
├── report/           index.html
└── test/             offline tests for the answer key, citation check, parser, retriever, generic mode
```

### Two corpora, because "who breaks?" has two kinds of answer

| Corpus | What it is | Why |
|---|---|---|
| `controlled` | 101-file TypeScript monorepo (`packages/{config,core,client,jobs,plugins,legacy,api,cli,auth,ratelimit,telemetry,storage,mail}`) whose retry policy chain is known by construction | a known answer set: twelve selected policy-flow checkpoints for M1 (not an exhaustive call graph — the omitted indirect callers are named in §6), each verified to exist at a specific line |
| `hono` | [`honojs/hono`](https://github.com/honojs/hono) at `aa9467bcdbb4fc82e2b94c12d6d7cf2692c432d6`, 385 `.ts`/`.md` files | the real thing: 2.48M characters, 863k prompt tokens in one request |

The controlled corpus is generated by `fixtures/generate-controlled.ts` and pinned by
`fixtures/controlled.lock.json` (per-file sha256). Regenerating it produces byte-identical
files, and `src/corpus.ts` refuses to run if anything drifts. The real corpus is pinned by
commit and refuses to run on a dirty tree or a different HEAD.

### Ground truth that cannot drift

A gold entry is not a line number; it is **the line that contains this exact string**:

```json
{ "path": "packages/legacy/src/billingClient.ts", "contains": "retries: DEFAULT_RETRIES,", "role": "legacy client passes the alias into its transport" }
```

`bun run verify` resolves every anchor on every run and fails if a string is missing or appears
twice in a file. Citation checking is the same idea in reverse: a model's quote, at least four
characters after whitespace normalisation, must occur in the six lines from two before the cited
line to three after it. Nothing else counts, so an invented `file:line` is reported as invalid
instead of being taken on faith.

### The two arms differ only in context

Both arms receive the same system prompt, the same question, the same JSON output schema, the
same `reasoning_effort: "low"`, the same `max_tokens: 16000` and the same `temperature: 1`.
The retrieval arm gets top-k BM25 chunks; the full arm gets every selected file of the frozen corpus
(`.ts` and `.md`, 385 of hono's 559 tracked files), once, with no chunking, no ranking and no
summarisation. Files are serialised with `N: ` line prefixes so a cited
line number can be checked mechanically.

### Scoring

| Metric | Definition |
|---|---|
| Recall | matched ground-truth lines / ground-truth lines (`path` equal, line within ±2, one-to-one maximum matching) |
| Precision | matched answers / all answer locations the model named |
| Answer location | any `file:line` the model named, whether it put it in `affected` or in `citations` — both are checked against ground truth and against the source |
| File recall | ground-truth files the model named at all / ground-truth files |
| Evidence completeness | required chain files cited / required chain files (per case) |
| Citation validity | quotes (at least four characters) that appear in that six-line window / every quote given |
| Cost | `usage.prompt_tokens`, measured wall time, truncation flag |

---

## 3. Reproduce

```sh
bun install
git clone https://github.com/honojs/hono.git .cache/hono
git -C .cache/hono fetch --depth 1 origin aa9467bcdbb4fc82e2b94c12d6d7cf2692c432d6
git -C .cache/hono checkout --detach FETCH_HEAD
bun run verify                     # resolves all 38 gold anchors against both corpora
bun test                           # offline: answer key, citation check, parser, BM25, generic mode
bun run bench --default-plan       # 28 requests (HONO_DIR defaults to .cache/hono)
bun run report                     # writes report/index.html
bun run bench --repo <path-or-url> --question "…"       # any tree, no answer key needed
```

- `HONO_DIR` defaults to `.cache/hono`; set it to any checkout of `honojs/hono` at
  `aa9467bcdbb4fc82e2b94c12d6d7cf2692c432d6`. The clone is shallow and detached, so the run is
  pinned to that commit.
- `SUBQ_API_KEY` must be in the environment. No key is stored in this repository, and
  `results/` contains no credentials. `--repo` refuses a URL with embedded credentials (use a git
  credential helper); `bun run` echoes its arguments, so `bun run --silent bench …` if one ever
  carries something you would not print.
- Individual runs: `bun run bench --arm full --case M1 --repeat 3 --out scratch-full/`,
  `bun run bench --arm retrieval --case M1 --top-k 20 --out scratch-k20/`.
- `bun run rescore` recomputes every score from the stored responses after an answer-key or rule
  change; it never calls the model.
- The controlled corpus needs no network and no key for `verify`/`test`; only a bench call
  reaches the API.

Savant settings used for every published number:

```json
{ "model": "subq-savant-1.4", "reasoning_effort": "low", "max_tokens": 16000, "temperature": 1 }
```

---

## 4. Run it on your own repository

The eight cases above need an answer key written before the first request. A judge does not
have one, so the same CLI also runs the two arms on any tree, with no key:

```sh
bun run bench --repo <path-or-url> --question "<your question>"          # both arms
bun run bench --repo <path-or-url> --question "<your question>" --dry-run # index only, no API call
bun run bench --repo <path-or-url> --question "<your question>" --gold my-key.json
```

- `--repo` takes a local checkout or a git URL (`https://`, `ssh`, `git@`); a URL is shallow-cloned
  once into `.cache/repos/` and pinned by the commit it resolved to. `--ref` fetches a specific
  commit or branch, `--refresh` re-clones.
- In a git checkout the file list comes from `git ls-files` (tracked plus untracked, minus
  ignored), so `.gitignore` material stays out of the context that leaves the machine; a tree that
  is not a git checkout is walked, skipping `.git`, `node_modules`, build output and vendored
  directories.
- Files are read by extension (default `ts,tsx,js,jsx,mjs,cjs,md`). `--max-files` (1200) and
  `--max-chars` (2,400,000, counted in characters after normalising line endings) bound the read.
  Files are visited in path order and the ones that fit are kept, so when anything is dropped the
  measured set is a subset of the tree, and the artefact records `truncated` plus how many files
  each cap dropped. It is a size bound, not a token guarantee — token density varies, which is why
  `--dry-run` prints an estimate and warns above 800k tokens.
- `--out` defaults to `out/<repo>-<commit>/` and may not point at `results/`, `report/`,
  `fixtures/`, `src/`, `test/`, `docs/` or the repository root: generic mode cannot overwrite the
  published evidence. The destination is validated before any model call.
- With no answer key, three things are still checked mechanically: every quote is looked up at
  the cited line in the actual file; the separately verified `file:line` locations of the
  full-context answer are compared against the retrieval context, so locations the retriever
  never saw are listed; and measured prompt tokens, wall time and their ratio are recorded.
- `--gold` takes `[{"path","contains","role"}]` — the same anchor format as
  `fixtures/cases.json` — and then both arms are scored with the same code as the published cases.
- Artefacts go to `out/<repo>-<commit>/results.json` and `summary.md`; the raw responses are
  kept, so a finding can be re-checked without calling the model again.

Measured example, run for this submission (the numbers are in
[`docs/repo-demo.json`](docs/repo-demo.json) and on the report page):

| `expressjs/express` @ `43fca52`, 146 files, 698k chars | Full context | BM25 top-8 |
|---|---:|---:|
| prompt tokens | 256,118 | 9,651 |
| wall time | 49.1 s | 45.1 s |
| locations named / quotes valid | 11 / 11 | 7 / 7 |
| verified full-context locations present in this arm's context | — | **7 of 11 (63.6%)** |

Question: *“Which code paths read the `trust proxy` setting, and what would change if its default
value were different?”* Retrieval answered fluently and every quote it gave was real — but its
context never contained the line that sets the default (`lib/application.js:99`), the
inheritance marker (`lib/application.js:111`), or `req.protocol`'s read of the compiled trust
function (`lib/request.js:301`). This is **not recall against ground truth**: there is none for
an arbitrary tree, so the full-context arm's own verified answer is the reference set, and a
location that arm missed is invisible. That limitation is printed with every generic run. The demo
keeps both raw answers and the retrieved spans in `docs/repo-demo.json`, so the 63.6% can be
recomputed without a model call.

**The published benchmark is untouched by this mode.** It reads its own tree, writes to its own
directory, never edits `fixtures/cases.json`, `results/` or `report/`, and `test/benchmark.test.ts`
asserts the 28-request plan, the 12-entry M1 answer key and all 28 stored records on every
`bun test`.

---

## 5. How Savant's long context was used

- One request per question, containing the entire corpus. No chunking, no retrieval, no
  map-reduce, no tool calls, no conversation history.
- **863,188 prompt tokens** in a single request on the real repository (385 files,
  2,480,000 characters), finishing in 16–131 s with `usage.prompt_tokens_details.cached_tokens`
  showing provider-side reuse across repeated questions about the same tree.
- The controlled corpus is 33,646 prompt tokens — deliberately far above what a single chunk
  holds, so the retrieval arm has to choose.
- `results/manifest.json` records the model, endpoint, reasoning effort, max tokens, corpus
  hashes, retrieval parameters and the exact run plan.

---

## 6. Findings and limitations

**Findings**

1. The gap is not "long context always wins". It is specific: a value that crosses package
   boundaries through an alias, a resolver and a registry is invisible to a chunk retriever
   even when the retriever is given 2× budget.
2. Retrieval misses are *silent in the citations they do give*: every quote verifies, the answer
   stays fluent, and the omitted call sites never appear. A model may even say that some paths are
   not in its context — the M1 top-8 answers do — which is an admission, not a recall score.
   Recall against ground truth is the only thing that surfaces the rest, which is why the tool exists.
3. Full context is not free: 17–166× the input tokens, and 3.6–131 s per question on this
   machine.

**Limitations**

- Eight questions, one model, one temperature, one retrieval configuration. This demonstrates
  a method; it is not a survey of RAG.
- **H1's key is eight selected checkpoints** along the trace (path decode → join → directory
  fallback → MIME → precompressed encoding → the three helpers), not every line that participates
  in serving a file. The question asks for every participating line, so 62.5% and 100% measure
  those checkpoints; the eight anchors are listed in `fixtures/cases.json`.
- Retrieval is BM25 with 800-token chunks / 100-token overlap. Hybrid retrieval, reranking or
  graph-aware retrieval would narrow the gap and is the honest next experiment.
- The controlled corpus is synthetic and its answer key is known by construction. It is a text
  fixture for retrieval experiments, not a runnable application: at least one module
  (`packages/plugins/src/authPlugin.ts`) imports a file the generator never wrote, so M4's
  registry paths are static wiring rather than executed code. The real-repository cases count
  only non-test source modules, and only for the two questions asked.
- Line matching uses a ±2 tolerance for every case. Exact-line matching (same answers, no
  tolerance) gives:

  | Case | Full context | Retrieval top-8 | Retrieval top-20 |
  |---|---:|---:|---:|
  | M1 | 70.8% (87.5%) | 25.0% (25.0%) | 33.3% (33.3%) |
  | M3 | 100% (100%) | 70.0% (90.0%) | 100% (100%) |
  | M4 | 80.0% (80.0%) | 60.0% (60.0%) | 60.0% (80.0%) |
  | H2 | 100% (100%) | 75.0% (100%) | — |
  | D1, D2, M2, H1 | unchanged | unchanged | — |

  Parentheses are the published tolerant figures. The tolerance gives credit for citing a call
  site one or two lines away. Exact matching narrows M1's lead (62.5 → 45.8 points), turns the
  H2 and M4 top-20 ties into full-context wins, and still yields no retrieval win.
- M1's twelve checkpoints leave out indirect callers of helpers that themselves retry with the
  default: `packages/api/src/orders.ts:10` and `packages/api/src/payments.ts:11` call `send()`, so
  those operations stop retrying too, but they are not in the key. The published percentages are
  recall against the twelve, not against every affected operation.
- Two M1 key entries (the plugin's alias fallback and the wrapper's `?? DEFAULT_RETRY_COUNT`)
  are defensive paths that the current resolver makes unreachable at runtime. They are kept
  because the metric is static reachability of the default, and that is stated with the key.
- Answers whose JSON is cut off are closed at the last complete item and flagged in
  `results.json`; truncation is reported, never hidden.
- Latency and token counts are from one Linux container, not a benchmark of Savant's service.
- **Corrections, published rather than folded in.** Two independent audits changed the answer
  key, and one changed a scoring rule. Every score was recomputed from the stored responses with
  `bun run rescore`; no model call was repeated.
  - M1: the first key listed 8 of the places the default reaches, an internal audit raised it to
    11 (retrieval 25.0% → 18.2%, full context 93.8% → 95.5%), and a second audit found the
    wrapper's pass-through call, raising it to 12 (retrieval 25.0%, full context 87.5%).
  - M4: the second audit found two links the key had skipped — the caller that names the retry
    stage as data and the dynamic lookup that serves it — so the key went from 3 to 5 locations
    (retrieval 60.0%, full context 80.0%, top-20 80.0%).
  - M3: the plugin-test anchor now points at the assertion that fails first when the budget is 0;
    recall is unchanged because both lines fall inside the ±2 tolerance.
  - After a later audit, matching became one-to-one and maximum-cardinality (a location satisfies at
    most one anchor), and the "quote contains the cited line" exception was removed. Recall is
    unchanged for all 28 responses. Precision fell in ten records because several answer locations
    could previously take credit for the same anchor (H1 full: 16 credited locations, eight anchors);
    precision is now 7–80% across all records and 7–67% across those ten. Evidence completeness
    changed with the required-file corrections: M1 retrieval 25.0% → 22.2%, M4 full 83.3% → 87.5%,
    M4 retrieval 66.7% → 50.0%, M4 top-20 100% → 75.0%.
  - The citation window was widened after the first pass: a quote that originally had to appear from the
    cited line through three lines after it may now start two lines before the cited line. One published
    citation depends on it: M1 retrieval repeat 1 cites `docs/caching.md:5` for text that is on line 4.
    Under the current rule 338 of 339 quotes verify.

  The larger keys are harder for both arms, and the M1 correction flatters retrieval relative to
  full context. Both audits, their findings and these numbers are in the repository history and
  on the report page.

---

## 7. Repository notes

- The hono source is **not redistributed** here. It is read from a local checkout of the public
  MIT-licensed repository at a pinned commit; only derived line numbers and quoted snippets
  appear in `results/` and `report/`, with attribution.
- The controlled corpus is original code written for this benchmark.
- Everything here is MIT licensed (see [LICENSE](LICENSE)).
- History: early audit notes were committed and later removed from the tree; they remain reachable
  in the git history, where they contain a few absolute workspace paths. No credential, API key or
  personal identifier was ever committed, and commit metadata carries the author's public address.
