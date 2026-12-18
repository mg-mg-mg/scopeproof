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

## 2. X post (275 weighted characters — fits)

```
Same model. Same question. Different context.

ScopeProof gave @subquadratic Savant a 385-file repo twice: top-8 chunks vs one 863,188-token request.

Tracing one URL to one served file: retrieval 62.5%, full context 100%.

github.com/mg-mg-mg/scopeproof
#BuiltWithSavant #contest
```

(273 weighted characters — fits. Numbers are the hono H1 case, so the post never mixes corpora.)

Attach 2–4 images from `docs/screenshots/` (the contest accepts screenshots in place of a video):

1. `01-recall-table.png` — the headline comparison table
2. `03-ground-truth-per-arm.png` — ground truth with ✔/✘ per arm
3. `04-two-answers.png` — the two answers side by side (the retrieval answer admits the call sites' paths are not in its context)
4. `02-missing-evidence.png` — the nine call sites retrieval never saw

Recommended: post the main post, then reply with the live report:

```
Behind it: a 101-file monorepo where one default reaches 11 call sites across 6 packages.

Retrieval: 18% recall. Full context: 95%.

Ground truth, per-line citation checks, and the cases where retrieval wins: mg-mg-mg.github.io/scopeproof
```

## 3. Entry form — field by field

| Field | Value |
|---|---|
| First name / Last name | **MG fills** (form requires the name on the entry) |
| Email | **MG fills** — use the address that should receive winner mail |
| Country of residence | **MG selects** (Republic of Korea) |
| Project name | `ScopeProof` |
| Short description (≤500 chars) | `ScopeProof asks whether retrieval and full-repository context really answer change-impact questions. It runs the same model, question and budget twice — BM25 top-8 chunks vs one 863,188-token request over 385 files — then scores both against a ground truth re-resolved from the frozen commit on every run, verifying each quote at its cited line. On a 101-file monorepo, retrieval found 18% of the call sites one default breaks; full context found 95%. Retrieval's wins are published too.` |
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
- `bun run verify` — all 35 ground-truth anchors resolve against both frozen corpora (M1 carries 11 of them).
- `bun test` — 36 tests pass.
- 28 measured requests stored with raw responses, `usage`, latency and truncation flags. Scores were
  recomputed from those stored responses (`bun run rescore`) after the answer key was corrected;
  no model call was repeated and the corrected key is in the repository history.
- No API key, token, environment file or local path is committed (`results/manifest.json` holds
  corpus hashes only).
- The hono source is not redistributed; only line-anchored quotes appear in results.

## 6. Known limits stated publicly

Eight questions, one model, one retrieval configuration, one repository; BM25 with 800-token
chunks; the controlled corpus is synthetic. These are in README §5, METHOD.md and the report's
"Limits" section, so a judge sees them without digging.
