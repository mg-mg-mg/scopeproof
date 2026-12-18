# SPEC — how ScopeProof was chosen, and what it promises

This file is the design record for the submission: the alternatives that were scored before any
code was written, the hook, and the mapping from the contest's four judging axes to specific
artefacts. It is published so that the result can be judged against the intent.

## 1. Five candidate approaches (scored before implementation)

Each candidate had to be buildable in the time available, use Savant's long context as the
*reason it works*, and be verifiable by a judge without running our server.

| # | Approach | One-line problem / solution | Differentiator | Scoring (see §1.1) |
|---|---|---|---|---|
| A | **RepoAtlas** | Answer "where is this implemented" over a whole repository in one request, with `file:line` citations. | Familiar; a second lookalike of the contest's own example. | 79 |
| B | **Clause Collider** | Find numeric and deadline conflicts between versions of the same contract, citing both clauses. | Real document intelligence, but the ground truth needs legal reading. | 84 |
| C | **Changelog Ledger** | Check whether APIs a project promised to remove still exist in the code. | Nice audit story; "promised" vs "changed plan" is ambiguous. | 83 |
| D | **ScopeProof (No-RAG Proof)** | Run the same question twice — top-k retrieval vs the whole repository — and score both against ground truth and the source itself. | Turns the contest's first judging axis into a measuring instrument. | **93** |
| E | **Session Never Sleeps** | Keep a multi-million-token working session alive without summarisation loss. | Long-horizon reliability cannot be demonstrated in the time available. | 70 |

### 1.1 Independent pre-implementation scoring

Scored on four axes before implementation by an independent reviewer session, 90-point cut:

| Approach | Originality /25 | Judging-fit /30 | 30-second hook /20 | Feasibility /25 | Total | Decision |
|---|---:|---:|---:|---:|---:|---|
| A | 14 | 25 | 16 | 24 | 79 | hold — the contest's example is the same shape |
| B | 21 | 28 | 18 | 17 | 84 | hold — verifying legal answers is out of reach |
| C | 22 | 26 | 18 | 17 | 83 | hold — "broken promise" vs "changed plan" is ambiguous |
| **D** | **24** | **30** | **19** | **20** | **93** | **selected** |
| E | 17 | 24 | 15 | 14 | 70 | rejected on feasibility |

Chosen: **D**, because it reuses the already-measured 682k-token single-request result, makes the
contest's tie-breaking axis (use of long context) the product itself, and its output is checkable
without trusting us. Rejected runner-up: **B**, whose answer key would have required legal
judgement that cannot be verified mechanically in the time available.

The largest known risk was making the retriever weak on purpose. That is why the retrieval arm is
BM25 with ordinary settings, two direct-lookup control questions are included, a top-20 sensitivity
run is published, and every miss — including full context's misses — appears in the report.

## 2. Prior art and differentiation

This is the first Contextmaxxing Competition; no winners are published yet, so there is no winning
entry to reverse-engineer ("first edition — no prior winners"). The published example entry points
Savant at a 2.3M-token monorepo in one request and maps auth paths.

Differentiation in one sentence: the example shows *what* a large context can answer; ScopeProof
measures *what a retriever cannot answer and a large context can*, with ground truth, per-line
citation checks and published counter-examples.

## 3. 30-second hook

**"You're about to change one default. Which callers will silently break?"**

First screen (already rendered when the page opens, no loading state):

| 0–5 s | the changed default (`DEFAULT_RETRY_COUNT: 3 → 0`) and the corpus size |
| 5–12 s | left: retrieval arm, right: full-context arm — recall, missed call sites, input tokens, latency |
| 12–22 s | ground truth against both arms, missed call sites marked |
| 22–30 s | "Missing evidence": the chain a retriever never saw, ending at the exact source line |

## 4. Judging axes → artefacts

The four axes are equally weighted in the published rules; the tie-break is use of long context.

| Axis | Where it is proven | Artefact |
|---|---|---|
| Use of long context | 863,188 measured prompt tokens in a single request over 385 files; no chunking, no retrieval; both arms identical otherwise | `results/manifest.json`, `results/results.json`, README §5, report KPI row |
| Technical execution | frozen corpora (commit pin + sha256 lock), ground truth re-resolved every run, citation verification, 75 offline tests, deterministic report build | `src/*.ts`, `test/*.test.ts`, `fixtures/controlled.lock.json` |
| Usefulness | the question it answers (change impact), the missing-call-site list with `file:line`, the honest statement of when retrieval is the right tool, and a generic `--repo` mode a judge can point at their own tree with their own question | report "Missing evidence" and "Run it on your own repository", README §1 and §4 |
| Originality | the contest's own tie-break axis turned into a measuring instrument, including the published cases where retrieval ties on recall or wins on cost | report "Recall against ground truth" (four ties, M4 top-20), README §1 |

## 5. Definition of done used for this release

- [x] Public repository with README stating how Savant was used
- [x] Measured results with raw responses, usage and latency (`results/results.json`)
- [x] Ground truth verified against the frozen corpus on every run (`bun run verify`)
- [x] Citation validity checked line by line
- [x] Offline tests green (`bun test`)
- [x] Static report reproducible without network (`bun run report`)
- [x] Generic `--repo <path-or-url>` mode with a measured example and documented limits (`src/repo.ts`, `src/compare.ts`, `docs/repo-demo.json`)
- [x] X post copy prepared with repo link, demo and the two required hashtags (`docs/submission.md`)
- [ ] X post published (owner action)
- [ ] Entry form submitted with the same links (owner action)
