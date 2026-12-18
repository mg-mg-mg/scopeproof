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
difference between the two runs is the context: top-8 BM25 chunks, or every file in one request.

| Case | Kind | Full context recall | Retrieval recall (top-8) | Retrieval recall (top-20) |
|---|---|---:|---:|---:|
| D1 — where is the compiled retry default declared | direct | **100%** | **100%** | — |
| D2 — what the policy doc states | direct | **100%** | **100%** | — |
| M1 — which call sites stop retrying if the default becomes 0 | multi-file | **95.5%** | 18.2% | 36.4% |
| M2 — which modules read the value through a compatibility alias | multi-file | **100%** | **100%** | **100%** |
| M3 — which tests fail and on which assertion | multi-file | **100%** | 90.0% | **100%** |
| M4 — which paths reach the plugin through a registry | multi-file | 66.7% | 66.7% | **100%** |
| H1 — trace `serveStatic` from request path to file (hono) | real repo | **100%** | 62.5% | — |
| H2 — impact set of `COMPRESSIBLE_CONTENT_TYPE_REGEX` (hono) | real repo | **100%** | **100%** | — |

What the numbers say, including the parts that do not flatter the headline:

- **Cross-package inheritance is where retrieval breaks.** In M1 the retry default reaches
  eleven call sites across six packages, two of them through a compatibility alias and one
  through a plugin registry. Retrieval never saw 9 of the 11 ground-truth call sites at top-8,
  and still missed 7 of 11 at top-20 with 2.1× the context. Full context found 10.5 of 11 on
  average (one run 11/11, one 10/11).
- **Retrieval is not a straw man.** It matched full context on both direct lookups, on the
  alias question, on the real-repository symbol question, and it *beat* full context at
  top-20 on M4. It needs **17× less input** on the controlled corpus (2.1k vs 33.6k prompt
  tokens per question) and **165× less** on the real repository (5.2k vs 863k).
- **Precision is modest for both arms** (15–83%). Both models over-cite, and the arm that sees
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
| `controlled` | 101-file TypeScript monorepo (`packages/{config,core,client,jobs,plugins,legacy,api,cli,auth,ratelimit,telemetry,storage,mail}`) whose retry policy chain is known by construction | an exact answer set: every call site that inherits the default is known, and each is verified to exist at a specific line |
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
twice in a file. Citation checking is the same idea in reverse: a model's quote must exist at
the line it cited (whitespace-normalised; the quote may start up to two lines before the cited
line and run up to three lines past it, and a quote that contains the cited line counts too), so
an invented `file:line` is counted as invalid instead of being taken on faith.

### The two arms differ only in context

Both arms receive the same system prompt, the same question, the same JSON output schema, the
same `reasoning_effort: "low"`, the same `max_tokens: 16000` and the same `temperature: 1`.
The retrieval arm gets top-k BM25 chunks; the full arm gets every file, once, with no chunking,
no filtering and no summarisation. Files are serialised with `N: ` line prefixes so a cited
line number can be checked mechanically.

### Scoring

| Metric | Definition |
|---|---|
| Recall | matched ground-truth lines / ground-truth lines (`path` equal, line within ±2) |
| Precision | matched answers / all answer locations the model named |
| Answer location | any `file:line` the model named, whether it put it in `affected` or in `citations` — both are checked against ground truth and against the source |
| File recall | ground-truth files the model named at all / ground-truth files |
| Evidence completeness | required chain files cited / required chain files (per case) |
| Citation validity | quotes that appear in that six-line window (or that contain the cited line) / quotes given |
| Cost | `usage.prompt_tokens`, measured wall time, truncation flag |

---

## 3. Reproduce

```sh
bun install
bun run verify                     # resolves all gold anchors against both corpora
bun test                           # offline: answer key, citation check, parser, BM25, generic mode
HONO_DIR=/path/to/hono bun run bench --default-plan   # 28 requests
bun run report                     # writes report/index.html
bun run bench --repo <path-or-url> --question "…"       # any tree, no answer key needed
```

- `HONO_DIR` must be a clone of `honojs/hono` at `aa9467bcdbb4fc82e2b94c12d6d7cf2692c432d6`
  (`git clone https://github.com/honojs/hono.git && git checkout aa9467b`).
- `SUBQ_API_KEY` must be in the environment. No key is stored in this repository, and
  `results/` contains no credentials.
- Individual runs: `bun run bench --arm full --case M1 --repeat 3 --out scratch-full/`,
  `bun run bench --arm retrieval --case M1 --top-k 20 --out scratch-k20/`.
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
- Files are read by extension (default `ts,tsx,js,jsx,mjs,cjs,md`), skipping `.git`,
  `node_modules`, build output and vendored trees. `--max-files` (1200) and `--max-chars`
  (2,400,000) cap the read; the character cap matches the largest request measured here
  (hono, 385 files, 863,188 prompt tokens), so the default cannot ask for more context than the
  benchmark already proved the model accepts. When a cap drops files the artefact and the console
  output say so, because a truncated tree is a prefix, not the repository.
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
location that arm missed is invisible. That limitation is printed with every generic run.

**The published benchmark is untouched by this mode.** It reads its own tree, writes to its own
directory, never edits `fixtures/cases.json`, `results/` or `report/`, and `test/benchmark.test.ts`
asserts the 28-request plan, the 11-entry M1 answer key and all 28 stored records on every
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
2. Retrieval misses are *silent*: answers stay fluent, citations stay valid for the lines they
   cite, and the omitted call sites simply never appear. Recall against ground truth is the
   only thing that surfaces them — which is why the tool exists.
3. Full context is not free: 16–165× the input tokens, and 60–130 s per question on this
   machine.

**Limitations**

- Eight questions, one model, one temperature, one retrieval configuration. This demonstrates
  a method; it is not a survey of RAG.
- Retrieval is BM25 with 800-token chunks / 100-token overlap. Hybrid retrieval, reranking or
  graph-aware retrieval would narrow the gap and is the honest next experiment.
- The controlled corpus is synthetic and its answer key is known by construction. The real
  repository cases count only non-test source modules, and only for the two questions asked.
- Answers whose JSON is cut off are closed at the last complete item and flagged in
  `results.json`; truncation is reported, never hidden.
- Latency and token counts are from one Linux container, not a benchmark of Savant's service.
- **Correction, published rather than folded in:** the first pass of the answer key for M1 listed
  8 of the 11 call sites that inherit the default. An internal audit caught it; the key was
  corrected and every score was recomputed from the stored responses with `bun run rescore`
  (no new model calls). The incomplete first key flattered retrieval (25.0% vs the corrected
  18.2%) and understated full context (93.8% vs 95.5%), because both arms were scored against a
  smaller, easier-to-hit answer set.

---

## 7. Repository notes

- The hono source is **not redistributed** here. It is read from a local checkout of the public
  MIT-licensed repository at a pinned commit; only derived line numbers and quoted snippets
  appear in `results/` and `report/`, with attribution.
- The controlled corpus is original code written for this benchmark.
- Everything here is MIT licensed (see [LICENSE](LICENSE)).
