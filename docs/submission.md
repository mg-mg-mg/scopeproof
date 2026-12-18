# Submission pack — Contextmaxxing ($40,000, deadline 2026-12-19 16:59 KST)

Everything below is ready to paste. Only the personal fields and the posting itself need MG.

## 1. Links

| What | URL |
|---|---|
| Public repository | https://github.com/mg-mg-mg/scopeproof |
| Live report (GitHub Pages) | https://mg-mg-mg.github.io/scopeproof/ |
| Report file in repo | https://github.com/mg-mg-mg/scopeproof/blob/main/report/index.html |
| Entry form | https://subq.ai/contextmax#entry-form |
| Rules | https://subq.ai/contextmax/rules |

## 2. X post (277 weighted characters — fits)

```
Same model. Same question. Different context.

ScopeProof gave @subquadratic Savant a 385-file repo twice: top-8 chunks vs one 863,188-token request.

8 checkpoints of one URL-to-file trace: retrieval 62.5%, full context 100%.

github.com/mg-mg-mg/scopeproof
#BuiltWithSavant #contest
```

(277 weighted characters — fits. Numbers are the hono H1 case, so the post never mixes corpora.)

Attach all four images from `docs/screenshots/` (the contest accepts screenshots in place of a video):

1. `01-recall-table.png` — the headline comparison table (H1 is eight selected checkpoints, not every line of the trace)
2. `03-ground-truth-per-arm.png` — ground truth with ✔/✘ per arm
3. `04-two-answers.png` — the two answers side by side (the retrieval answer admits the call sites' paths are not in its context)
4. `02-missing-evidence.png` — the ground-truth locations retrieval never saw

Recommended: post the main post, then reply with the live report:

```
Behind it: a 101-file monorepo where one default reaches 12 scored policy-flow checkpoints across 7 packages.

Retrieval 25% recall, full context 88%. Ties are published too.

Run it on your own repo:
bun run bench --repo <path> --question "..."

mg-mg-mg.github.io/scopeproof
```

(The reply fits 280 characters — the bare report URL weighs as 23. The `--repo` line is the
judge-facing part: the same CLI runs the comparison on any repository, no answer key needed.)

## 3. Entry form — field by field

| Field | Value |
|---|---|
| First name / Last name | **MG fills** (form requires the name on the entry) |
| Email | **MG fills** — use the address that should receive winner mail |
| Country of residence | **MG selects** (Republic of Korea) |
| Project name | `ScopeProof` |
| Short description (≤500 chars) | `ScopeProof asks whether retrieval or full-repository context really answers change-impact questions. It runs the same model, question and budget twice — BM25 top-8 chunks vs one 863,188-token request over 385 files — then scores both against ground truth re-resolved from the frozen commit, checking every quote at its cited line. On a 101-file monorepo, retrieval found 25% of the 12 policy-flow checkpoints we score; full context found 88%. The same CLI runs on any repository you point it at.` (495 chars) |
| Public repo link | `https://github.com/mg-mg-mg/scopeproof` |
| Link to your X post | paste the URL of the post after publishing |
| 18+ / eligibility / rules checkbox | **MG checks** |

## 4. Four-minute runbook

1. Copy the post text from §2. Attach `01`, `03`, `04` (and `02` if you want four images).
2. Post on X. Copy the post URL.
3. Reply to your own post with the live report link from §2.
4. Open the entry form, paste project name, description and repo link, paste the post URL, fill your
   name/email/country, tick the box, submit.
5. Keep the confirmation screen or email; that is the receipt for the entry.

## 5. What is already verified

- Repository is public, `main` is pushed, Pages is live and renders the report.
- `bun run bench --repo <path-or-url> --question "..."` was run end to end on `expressjs/express`
  at `43fca52` (146 files): 11 verified full-context locations, 7 of them present in the retrieval
  context (63.6%), full arm 26.5× the retrieval arm's input tokens. Evidence: `docs/repo-demo.json`,
  section "Run it on your own repository" on the report page.
- `bun run verify` — all 38 ground-truth anchors resolve against both frozen corpora (M1 carries 12 of them).
- `bun test` — 86 tests pass, including the integrity guard for the published benchmark
  (28-request plan, 12-entry M1 key, all 28 stored records re-scored from their raw responses)
  and generic `--repo` loading, output isolation and CLI hardening.
- 28 measured requests stored with raw responses, `usage`, latency and truncation flags. Scores were
  recomputed from those stored responses (`bun run rescore`) after two answer-key corrections;
  no model call was repeated and both corrections are disclosed in README §6 and on the report page.
- No API key, token, environment file or local path is committed (`results/manifest.json` holds
  corpus hashes only).
- The hono source is not redistributed; only line-anchored quotes appear in results.

## 6. Known limits stated publicly

Eight questions, one model, one retrieval configuration, one repository; BM25 with 800-token
chunks; the controlled corpus is synthetic. Generic `--repo` mode has no answer key, so its
"coverage" number is measured against the full-context arm's own verified answer, not against
ground truth — the page and README say so. These are in README §6, METHOD.md §6 and the report's
"Limits" section, so a judge sees them without digging.
