# Method — how ScopeProof avoids grading itself

A benchmark that compares "retrieval" with "long context" is easy to rig: pick only questions
retrieval is bad at, weaken the retriever, or let the answer key drift until it matches whatever
the preferred arm said. This file records the decisions that were fixed *before* the first
measured request, so a reader can check them against the results.

## 1. Fixed before measuring

| Decision | Value | Why |
|---|---|---|
| Model | `subq-savant-1.4` via `https://api.subq.ai/v1/chat/completions` | one model for both arms |
| `reasoning_effort` | `low` | the least reasoning Savant offers ("thinking cannot be disabled"); identical for both arms |
| `max_tokens` | `16000` | reasoning and answer share the budget; a smaller cap truncated the full arm and would have made it look worse |
| `temperature` | `1` | the only value Savant accepts |
| System prompt, question, JSON schema | byte-identical across arms | the context is the only variable |
| Retrieval | BM25, 800-token chunks, 100-token overlap, top-8 | ordinary defaults; not tuned against these questions |
| Retrieval sensitivity | top-20 re-run on the four controlled multi-file cases (M1–M4) | if the gap closes with budget, say so |
| Answer key | written before the first request and corrected twice after measurement, each correction disclosed with its effect | cannot be edited to fit an answer without saying so |
| Direct-lookup controls | 2 of 8 questions | if retrieval could not win *any* question, the comparison would be suspect |
| Both arms' failures | published | a case where full context loses is reported like any other |

## 2. Why the controlled corpus is 101 files

An earlier draft used ten files. At ten files a single chunk holds a whole file, so a top-20
retrieval call would have received the entire corpus and the comparison would have been
meaningless — the retriever would look perfect for the wrong reason. The chain was therefore
spread over seven packages and the corpus padded with realistic unrelated packages (auth, rate
limit, telemetry, storage, mail). The measured effect: the controlled corpus is 101 chunks, and
top-8 selects 7.9% of them (3.3–6.5% of source characters across the six controlled questions;
5.6% for M1). Retrieval is
measured, not handicapped: it ties full context on both direct questions and on three of the four
top-20 comparisons, and it needs 17× less input on the controlled corpus. It does not win any
comparison on recall.

## 3. Why some questions are scored against "symbol reference sets"

On the real repository, a behavioural answer key cannot be known by construction. The two hono
cases are therefore:

- **H1** a trace: the chain path → decode → join → directory fallback → MIME → precompressed
  encoding is enumerated in the source, and each hop is anchored to one line.
- **H2** a reference set: the non-test modules that consume a specific exported symbol.

Both are mechanical: anyone can re-derive the key from the pinned commit with `grep`. Neither
depends on our judgement of what "should" break.

## 3.5 Rules that were fixed in code, and one correction

- **What counts as an answer.** A `file:line` counts whether the model put it in `affected` or in
  `citations`. Both fields are checked against ground truth and against the source. Matching is
  one-to-one and maximum-cardinality, so a citation between two anchors earns one match, and every
  supplied quote is checked even when two share a location.
- **When a quote verifies.** The quoted text, at least four characters long after whitespace
  normalisation, must appear from two lines before the cited line to three lines after it. Nothing
  else counts. Matching a call site uses a ±2 tolerance on its line number.
- **Corrections (three rounds).** The third, after another audit, tightened matching to one-to-one
  maximum cardinality and removed the containment exception: recall is unchanged, precision in ten
  records is lower (7–80%), and M1/M4 evidence completeness changed when required files were added.
- **Correction (answer key, two rounds).** The first version of the M1 answer key listed 8 of the places the
  retry default reaches; an internal audit raised it to 11 (retrieval 25.0% against the corrected
  18.2%; full context 93.8% against 95.5%). A second, independent audit found the wrapper's
  pass-through call (`withRetry.ts:42`), raising the key to 12: retrieval 25.0%, full context 87.5%.
  The same audit showed the M4 key listed the literal registry lookup but not the caller that names
  the retry stage as data or the dynamic lookup that serves it; the key went from 3 to 5 locations
  (retrieval 60.0%, full context 80.0%). The M3 plugin anchor was moved to the assertion that fails
  first when the budget is 0; recall did not change because both lines fall inside the ±2 tolerance.
  Every score was recomputed from the stored responses with `bun run rescore`; no model call was
  repeated. Both rounds are in the repository history and on the report page.
- **Inclusion rule for a key.** M1 counts twelve **selected policy-flow checkpoints**: the resolver
  merge, direct call sites and pass-throughs whose policy comes from the compiled default, the
  defensive fallbacks, the alias readers, and the plugin's status decision. The declaration itself is
  D1's answer. The set is not an exhaustive call graph — indirect callers of a helper that retries
  with the default (`orders.ts:10`, `payments.ts:11` call `send()`) are outside it — so every M1
  percentage is recall against these twelve. Two entries (the plugin's alias fallback and the wrapper's `?? DEFAULT_RETRY_COUNT`) are
  static references that the current resolver makes unreachable at runtime; they are kept because
  the question is what a change reaches, not what executes today. The synthetic corpus is a text
  fixture, not a runnable app: `packages/plugins/src/authPlugin.ts` imports a file the generator
  never wrote, so M4's registry paths are static wiring.
- **Tolerance.** Every case matches a location within ±2 lines. Exact-line matching, computed from
  the same stored answers: M1 full 70.8% (87.5%), M3 retrieval top-8 70.0% (90.0%), M4 top-20
  60.0% (80.0%), H2 retrieval 75.0% (100.0%); the other cases are unchanged. Exact matching narrows
  M1's lead, turns the H2 and M4 top-20 ties into full-context wins, and produces no retrieval win.

## 4. What would change the conclusion

- A hybrid or reranked retriever closing the M1 gap would show the failure is about retrieval
  strength, not about chunking as such.
- A second repository would show whether the alias/registry pattern is representative.
- More repeated samples would show how much of the difference is sampling noise. Temperature is
  fixed at 1 (Savant's only value), so repeats vary only by sampling. The four controlled
  multi-file cases are already run twice; both repeats are in `results/results.json` — on M1 the
  full arm scored 11/12 and 10/12, and the retrieval arm 3/12 twice. H1 and H2 ran once per arm.

## 6. Generic mode (`--repo`): what it measures, and what it refuses to claim

The eight published cases are frozen on purpose. Generic mode is the opposite: it reads whatever
tree the reader points at, records what it read (commit, file count, characters, caps hit) and
writes to its own directory. It changes nothing in `fixtures/cases.json`, `results/` or `report/`.

- **What is checked without an answer key.** (a) Citation validity: every quote must occur at the
  cited line, with the same six-line window and ±2 line tolerance as the published scoring.
  (b) Coverage: the set of reference locations is the full-context arm's own answer, filtered to
  items whose quotes verify in the source; the retrieval arm's context either contained each of
  those locations or did not. (c) Cost: measured `usage.prompt_tokens`, wall time and their ratio.
- **What that coverage is not.** It is not recall. A location the full-context arm missed is
  invisible, and the model's own reading of "which locations matter" is the reference. The console
  output, `summary.md` and the report all say so next to the number. `--gold` replaces the reference
  set with a real key and scores both arms with `src/score.ts`.
- **Why caps are reported, not silent.** A tree larger than `--max-chars` or `--max-files` is cut
  in path order. The artefact records `truncated` and how many files each cap dropped, so a reader
  can tell a whole-repository result from a prefix of one.
- **Integrity guard.** `test/benchmark.test.ts` re-asserts the published plan (28 requests), the
  12-entry M1 answer key, the presence of raw responses and usage for all 28 records, and the
  headline numbers the documentation cites. A feature that disturbed the benchmark fails the test
  suite before it can be published.

## 7. Publication rules followed

- The hono source is read from a local checkout of the public MIT-licensed repository; it is not
  redistributed. Only derived line numbers and short quoted snippets appear in results.
- No API key, token, environment file or personal path is committed. `results/manifest.json`
  records corpus hashes, not credentials.
- Every number in the README comes from `results/results.json`; nothing is estimated in prose.
