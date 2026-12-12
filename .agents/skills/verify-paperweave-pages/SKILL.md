---
name: verify-paperweave-pages
description: Verify PaperWeave's in-place PDF editing in the actual web app. Use when changing Pages editing, layout, build landing, or its feel scorecard.
---

# Verify editing in Pages

The user opens a LaTeX paper in Pages, edits a printed line, and sees the paper settle to the resulting PDF. Prove the relevant interaction and its saved result on the same build.

## Choose the smallest proof

| User action                                             | Existing coverage                                                     | Evidence to collect                                                                                                  |
| ------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Type into a settled paragraph while the next build runs | `tests/e2e/pages-settle.spec.ts` and `tests/e2e/pages-typing.spec.ts` | Exact edited source and caret, the held lines during typing, and the new PDF lines when the build lands              |
| Edit across columns or in the appendix                  | `tests/e2e/pages-columns.spec.ts`                                     | Correct sheet and column, the named edited line and its neighbor in the served PDF and editor, and the exported edit |
| Check the whole paper through its normal edit sequence  | `tests/e2e/pages-feel.spec.ts`                                        | All 17 scores, measured coverage, and the evidence for any changed criterion                                         |

Use existing small tests or recorded public build and frame evidence to isolate the cause. Use the same case on main and the fix when asserting a regression. A causal test that replaces a response can prove a fallback. Also drive an unmodified route to prove what a writer experiences.

## Launch and check the slot

Use the [README test setup](../../../README.md#testing) and the allocated ports, services, and browser gate from [the round handoff](../../../docs/pages/handoff/FEEL-ROUND.md#part-7-how-the-work-was-run). Before launching, verify the served checkout matches the intended SHA, the slot belongs to this run, its database is private to the run, and the required services and TeX image are ready. Record the head, base, fixture, test, and build image. Join an existing result for those inputs before starting a duplicate run.

For a public edit-and-save check through the normal route, with the allocated slot's environment already loaded, run:

```bash
CI=1 PAGES=1 pnpm exec playwright test tests/e2e/pages-columns.spec.ts \
  --project=e2e --grep 'Copied and Perturbed' --workers=1 --retries=0 --trace off
```

This case opens a real two-column paper, displays its title and final abstract row, types a word, and compares the exported source. Its initial settlement helper can run the real line-map worker directly. For a controlled held-map check, select `type, build, settle` in `tests/e2e/pages-settle.spec.ts` with the same flags.

For the full scorecard, follow [Running it](../../../docs/pages-feel.md#running-it). Supply the verified owner's fixture through `FEEL_ICML_KIT` only in its allocated private run. Keep the launch and score settings identical across comparisons.

## Read the result and release the slot

Drive trusted mouse and keyboard input. Derive expected source bytes from the starting source and intended edit. Capture the edited row and its neighbors, the caret or focus where relevant, and the PDF and line-map identity for the build the editor shows. Check the persisted or exported source. Look for a positive witness in score coverage. An unchanged numerator can hide a row that dropped out of the comparison.

Keep the run status and logs in a private evidence directory outside the checkout. Copy the ignored `test-results/feel/` directory there before cleanup or the next run. Preserve that evidence when releasing the allocated ports and deleting only the run's temporary data. Keep private fixture inputs and their contents out of commits and public evidence.

Record required CI, the exact-head owner scorecard, and performance observations separately. Follow the handoff for merge eligibility, exact measurements, and any scorecard-baseline changes.
