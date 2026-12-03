# Edit in the PDF: spike result

Question: can a click on the compiled PDF be resolved to the exact LaTeX source piece (inline math, display math, `\cite`, `\ref`, heading, caption, prose sentence) accurately enough to let the user edit that piece in place?

## Gate decision

**STOP (no-go) for editing through the SyncTeX + parser resolver.** The rule was "wrong ≥ 2% overall → stop". On the independent hand labels, with the lenient same-piece scoring, the resolver returns a wrong piece on 15 of 326 clicks: 4.6%, Wilson 95% interval 2.8% to 7.5%. The whole interval is above 2%. With exact spans it is 49 of 326 (15.0%).

No other branch of the gate is reachable:

| Gate branch               | Threshold (Wilson bound)                     | Measured on all 326 hand labels, same piece                                           | Met     |
| ------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------- | ------- |
| ship all kinds            | wrong < 1%, math/cite/ref ≥ 98%, prose ≥ 95% | wrong UB 7.5%; math/cite/ref 60/85 correct, LB 60.2%; prose 111/132 correct, LB 76.9% | no      |
| constructs only           | wrong < 1%                                   | constructs (all but prose) 2/144 wrong, UB 4.9%                                       | no      |
| only kinds under 1% wrong | overall wrong 1–2%                           | overall wrong 4.6% (interval 2.8–7.5%)                                                | no      |
| stop                      | overall wrong ≥ 2%                           | 4.6%, lower bound 2.8%                                                                | **yes** |

Two things to know before reading that as a verdict on the feature:

- The stop applies to the **SyncTeX resolver as an edit target**. It is still a sound jump-to-source resolver: when it cannot tell, it refuses (50 of 50 "should refuse" clicks were refused), and a wrong jump costs the user nothing.
- The marker map, the other candidate, **does not pass either** on what was measured here (see Production mapping). So today's answer for the feature as a whole is "not yet", with one bounded next step, not "never".

A limit of the spike itself: this corpus could only fail the gate. A Wilson upper bound under 1% needs at least 381 clicks with zero wrong; the largest single kind here has 132. Kinds with no wrong answer at all (display 0/20, cite 0/26, heading 0/27, caption 0/12 on hand labels, same piece) are therefore "no error seen", with upper bounds of 12–24%, not "under 1%".

## What was measured

- 10 small papers: 8 tuning papers and 2 held-out papers (`real-acm`, `real-natbib`) that only this evaluation opened. All are 1–3 pages.
- **Marker truth**: each paper built twice, plain and with `\pwmark` position markers around every piece the parser finds (`scripts/pdf-edit/markers.ts`). The harness clicks at each marker position and expects that piece.
- **Hand labels**: 249 clicks on the tuning papers (`research/pdf-edit/labels/*.json`) and 77 on the held-out papers (`research/pdf-edit/labels/heldout/`), chosen from the page and the source by hand, without the parser, SyncTeX or the resolver.
- Scores: **exact** = same file, kind and byte span. **Same piece** also accepts the heading or caption argument instead of the whole command, and sentence spans that differ only in boundary white space. Merged or split sentences get no credit in either.
- Wilson bounds are for correlated clicks (several per piece, few papers), so treat them as optimistic.

### Two defects in the marker-truth measurement

Found while evaluating; neither is fixed, since this node does not edit code. They change how tables (a) and (c) should be read.

1. **The resolver is run on the marked source.** `eval.ts` resolves marker clicks against the marked build, so the resolver parses text full of `\pwmark{..}{..}` commands. That alone produces most of the "wrong" sentences. Re-running the same click points against the plain build (layout permitting) gives:

   | Marker points, same piece                            | correct | wrong | refused |
   | ---------------------------------------------------- | ------- | ----- | ------- |
   | tuning, as `eval.ts` scores it (marked build), n=241 | 59      | 73    | 109     |
   | tuning, same points on the plain build               | 138     | 14    | 89      |
   | held-out, as `eval.ts` scores it, n=59               | 7       | 24    | 28      |
   | held-out, same points on the plain build             | 37      | 5     | 17      |

   The "NO-GO: sentence 118/81/34" line in `research/pdf-edit/results/report.md` pools these contaminated marker points with the hand labels. The direction of its conclusion holds; the sentence problem is roughly a quarter of the size it shows (21 wrong sentence clicks, not 81).

2. **Marker click points are not where a person clicks.** A multi-line piece is clicked at its first character and 3 pt right of it; a heading is clicked at its marker, which sits on the section number, and the hand-label convention says a click on a generated number must be refused. So 36 of 39 heading marker points "fail" by refusing, while every one of the 27 hand-labelled heading clicks (on the title words) resolves to the right heading.

Because of both, **the hand labels are the measurement to trust** for the gate. Marker truth is reported below as asked.

## The three per-kind tables

Columns: n, then count and share for correct, wrong and refused; the Wilson 95% lower bound of the correct share; the Wilson 95% upper bound of the wrong share. "refusal" rows are clicks on generated text (page, section and equation numbers, bibliography entries, `Abstract`): correct there means the resolver refused.

### (a) Marker truth, tuning papers (8 papers, 241 click points)

As `eval.ts` scores it, resolver on the marked build:

Exact span:

| Kind                  | n   | correct    | wrong      | refused     | Wilson 95% LB, correct | Wilson 95% UB, wrong |
| --------------------- | --- | ---------- | ---------- | ----------- | ---------------------- | -------------------- |
| math                  | 29  | 18 (62.1%) | 1 (3.4%)   | 10 (34.5%)  | 44.0%                  | 17.2%                |
| display               | 6   | 2 (33.3%)  | 0 (0.0%)   | 4 (66.7%)   | 9.7%                   | 39.0%                |
| cite                  | 12  | 0 (0.0%)   | 0 (0.0%)   | 12 (100.0%) | 0.0%                   | 24.2%                |
| ref                   | 15  | 0 (0.0%)   | 1 (6.7%)   | 14 (93.3%)  | 0.0%                   | 29.8%                |
| heading               | 39  | 0 (0.0%)   | 3 (7.7%)   | 36 (92.3%)  | 0.0%                   | 20.3%                |
| caption               | 5   | 5 (100.0%) | 0 (0.0%)   | 0 (0.0%)    | 56.6%                  | 43.4%                |
| sentence              | 135 | 32 (23.7%) | 70 (51.9%) | 33 (24.4%)  | 17.3%                  | 60.1%                |
| refusal               | 0   | –          | –          | –           | –                      | –                    |
| **math + cite + ref** | 56  | 18 (32.1%) | 2 (3.6%)   | 36 (64.3%)  | 21.4%                  | 12.1%                |
| **all**               | 241 | 57 (23.7%) | 75 (31.1%) | 109 (45.2%) | 18.7%                  | 37.2%                |

Same piece:

| Kind                  | n   | correct    | wrong      | refused     | Wilson 95% LB, correct | Wilson 95% UB, wrong |
| --------------------- | --- | ---------- | ---------- | ----------- | ---------------------- | -------------------- |
| math                  | 29  | 18 (62.1%) | 1 (3.4%)   | 10 (34.5%)  | 44.0%                  | 17.2%                |
| display               | 6   | 2 (33.3%)  | 0 (0.0%)   | 4 (66.7%)   | 9.7%                   | 39.0%                |
| cite                  | 12  | 0 (0.0%)   | 0 (0.0%)   | 12 (100.0%) | 0.0%                   | 24.2%                |
| ref                   | 15  | 0 (0.0%)   | 1 (6.7%)   | 14 (93.3%)  | 0.0%                   | 29.8%                |
| heading               | 39  | 2 (5.1%)   | 1 (2.6%)   | 36 (92.3%)  | 1.4%                   | 13.2%                |
| caption               | 5   | 5 (100.0%) | 0 (0.0%)   | 0 (0.0%)    | 56.6%                  | 43.4%                |
| sentence              | 135 | 32 (23.7%) | 70 (51.9%) | 33 (24.4%)  | 17.3%                  | 60.1%                |
| refusal               | 0   | –          | –          | –           | –                      | –                    |
| **math + cite + ref** | 56  | 18 (32.1%) | 2 (3.6%)   | 36 (64.3%)  | 21.4%                  | 12.1%                |
| **all**               | 241 | 59 (24.5%) | 73 (30.3%) | 109 (45.2%) | 19.5%                  | 36.4%                |

Same click points, resolver on the plain build (same piece). Not valid for `ams-multifile`, whose layout moves with markers (below); 5 of the 14 wrong answers are clicks below the shift in that paper:

| Kind                  | n   | correct     | wrong     | refused    | Wilson 95% LB, correct | Wilson 95% UB, wrong |
| --------------------- | --- | ----------- | --------- | ---------- | ---------------------- | -------------------- |
| math                  | 29  | 16 (55.2%)  | 3 (10.3%) | 10 (34.5%) | 37.5%                  | 26.4%                |
| display               | 6   | 2 (33.3%)   | 0 (0.0%)  | 4 (66.7%)  | 9.7%                   | 39.0%                |
| cite                  | 12  | 7 (58.3%)   | 0 (0.0%)  | 5 (41.7%)  | 32.0%                  | 24.2%                |
| ref                   | 15  | 12 (80.0%)  | 1 (6.7%)  | 2 (13.3%)  | 54.8%                  | 29.8%                |
| heading               | 39  | 2 (5.1%)    | 0 (0.0%)  | 37 (94.9%) | 1.4%                   | 9.0%                 |
| caption               | 5   | 5 (100.0%)  | 0 (0.0%)  | 0 (0.0%)   | 56.6%                  | 43.4%                |
| sentence              | 135 | 94 (69.6%)  | 10 (7.4%) | 31 (23.0%) | 61.4%                  | 13.1%                |
| refusal               | 0   | –           | –         | –          | –                      | –                    |
| **math + cite + ref** | 56  | 35 (62.5%)  | 4 (7.1%)  | 17 (30.4%) | 49.4%                  | 17.0%                |
| **all**               | 241 | 138 (57.3%) | 14 (5.8%) | 89 (36.9%) | 50.9%                  | 9.5%                 |

### (b) Hand labels, tuning papers (8 papers, 249 clicks, plain build)

Exact span:

| Kind                  | n   | correct     | wrong       | refused    | Wilson 95% LB, correct | Wilson 95% UB, wrong |
| --------------------- | --- | ----------- | ----------- | ---------- | ---------------------- | -------------------- |
| math                  | 38  | 25 (65.8%)  | 1 (2.6%)    | 12 (31.6%) | 49.9%                  | 13.5%                |
| display               | 16  | 10 (62.5%)  | 0 (0.0%)    | 6 (37.5%)  | 38.6%                  | 19.4%                |
| cite                  | 20  | 14 (70.0%)  | 0 (0.0%)    | 6 (30.0%)  | 48.1%                  | 16.1%                |
| ref                   | 13  | 11 (84.6%)  | 1 (7.7%)    | 1 (7.7%)   | 57.8%                  | 33.3%                |
| heading               | 20  | 0 (0.0%)    | 20 (100.0%) | 0 (0.0%)   | 0.0%                   | 100.0%               |
| caption               | 7   | 0 (0.0%)    | 6 (85.7%)   | 1 (14.3%)  | 0.0%                   | 97.4%                |
| sentence              | 98  | 86 (87.8%)  | 11 (11.2%)  | 1 (1.0%)   | 79.8%                  | 19.0%                |
| refusal               | 37  | 37 (100.0%) | 0 (0.0%)    | 0 (0.0%)   | 90.6%                  | 9.4%                 |
| **math + cite + ref** | 71  | 50 (70.4%)  | 2 (2.8%)    | 19 (26.8%) | 59.0%                  | 9.7%                 |
| **all**               | 249 | 183 (73.5%) | 39 (15.7%)  | 27 (10.8%) | 67.7%                  | 20.7%                |

Same piece:

| Kind                  | n   | correct     | wrong      | refused    | Wilson 95% LB, correct | Wilson 95% UB, wrong |
| --------------------- | --- | ----------- | ---------- | ---------- | ---------------------- | -------------------- |
| math                  | 38  | 25 (65.8%)  | 1 (2.6%)   | 12 (31.6%) | 49.9%                  | 13.5%                |
| display               | 16  | 10 (62.5%)  | 0 (0.0%)   | 6 (37.5%)  | 38.6%                  | 19.4%                |
| cite                  | 20  | 14 (70.0%)  | 0 (0.0%)   | 6 (30.0%)  | 48.1%                  | 16.1%                |
| ref                   | 13  | 11 (84.6%)  | 1 (7.7%)   | 1 (7.7%)   | 57.8%                  | 33.3%                |
| heading               | 20  | 20 (100.0%) | 0 (0.0%)   | 0 (0.0%)   | 83.9%                  | 16.1%                |
| caption               | 7   | 6 (85.7%)   | 0 (0.0%)   | 1 (14.3%)  | 48.7%                  | 35.4%                |
| sentence              | 98  | 86 (87.8%)  | 11 (11.2%) | 1 (1.0%)   | 79.8%                  | 19.0%                |
| refusal               | 37  | 37 (100.0%) | 0 (0.0%)   | 0 (0.0%)   | 90.6%                  | 9.4%                 |
| **math + cite + ref** | 71  | 50 (70.4%)  | 2 (2.8%)   | 19 (26.8%) | 59.0%                  | 9.7%                 |
| **all**               | 249 | 209 (83.9%) | 13 (5.2%)  | 27 (10.8%) | 78.9%                  | 8.7%                 |

### (c) Held-out papers (`real-acm`, `real-natbib`)

Hand labels (77 clicks, plain build). This is the cleanest number in the report:

Exact span:

| Kind                  | n   | correct     | wrong      | refused    | Wilson 95% LB, correct | Wilson 95% UB, wrong |
| --------------------- | --- | ----------- | ---------- | ---------- | ---------------------- | -------------------- |
| math                  | 2   | 2 (100.0%)  | 0 (0.0%)   | 0 (0.0%)   | 34.2%                  | 65.8%                |
| display               | 4   | 2 (50.0%)   | 0 (0.0%)   | 2 (50.0%)  | 15.0%                  | 49.0%                |
| cite                  | 6   | 6 (100.0%)  | 0 (0.0%)   | 0 (0.0%)   | 61.0%                  | 39.0%                |
| ref                   | 6   | 2 (33.3%)   | 0 (0.0%)   | 4 (66.7%)  | 9.7%                   | 39.0%                |
| heading               | 7   | 0 (0.0%)    | 7 (100.0%) | 0 (0.0%)   | 0.0%                   | 100.0%               |
| caption               | 5   | 0 (0.0%)    | 1 (20.0%)  | 4 (80.0%)  | 0.0%                   | 62.4%                |
| sentence              | 34  | 25 (73.5%)  | 2 (5.9%)   | 7 (20.6%)  | 56.9%                  | 19.1%                |
| refusal               | 13  | 13 (100.0%) | 0 (0.0%)   | 0 (0.0%)   | 77.2%                  | 22.8%                |
| **math + cite + ref** | 14  | 10 (71.4%)  | 0 (0.0%)   | 4 (28.6%)  | 45.4%                  | 21.5%                |
| **all**               | 77  | 50 (64.9%)  | 10 (13.0%) | 17 (22.1%) | 53.8%                  | 22.3%                |

Same piece:

| Kind                  | n   | correct     | wrong    | refused    | Wilson 95% LB, correct | Wilson 95% UB, wrong |
| --------------------- | --- | ----------- | -------- | ---------- | ---------------------- | -------------------- |
| math                  | 2   | 2 (100.0%)  | 0 (0.0%) | 0 (0.0%)   | 34.2%                  | 65.8%                |
| display               | 4   | 2 (50.0%)   | 0 (0.0%) | 2 (50.0%)  | 15.0%                  | 49.0%                |
| cite                  | 6   | 6 (100.0%)  | 0 (0.0%) | 0 (0.0%)   | 61.0%                  | 39.0%                |
| ref                   | 6   | 2 (33.3%)   | 0 (0.0%) | 4 (66.7%)  | 9.7%                   | 39.0%                |
| heading               | 7   | 7 (100.0%)  | 0 (0.0%) | 0 (0.0%)   | 64.6%                  | 35.4%                |
| caption               | 5   | 1 (20.0%)   | 0 (0.0%) | 4 (80.0%)  | 3.6%                   | 43.4%                |
| sentence              | 34  | 25 (73.5%)  | 2 (5.9%) | 7 (20.6%)  | 56.9%                  | 19.1%                |
| refusal               | 13  | 13 (100.0%) | 0 (0.0%) | 0 (0.0%)   | 77.2%                  | 22.8%                |
| **math + cite + ref** | 14  | 10 (71.4%)  | 0 (0.0%) | 4 (28.6%)  | 45.4%                  | 21.5%                |
| **all**               | 77  | 58 (75.3%)  | 2 (2.6%) | 17 (22.1%) | 64.6%                  | 9.0%                 |

Marker truth as `eval.ts` scores it (59 click points, marked build):

Exact span:

| Kind                  | n   | correct    | wrong      | refused    | Wilson 95% LB, correct | Wilson 95% UB, wrong |
| --------------------- | --- | ---------- | ---------- | ---------- | ---------------------- | -------------------- |
| math                  | 2   | 1 (50.0%)  | 0 (0.0%)   | 1 (50.0%)  | 9.5%                   | 65.8%                |
| display               | 2   | 2 (100.0%) | 0 (0.0%)   | 0 (0.0%)   | 34.2%                  | 65.8%                |
| cite                  | 6   | 0 (0.0%)   | 0 (0.0%)   | 6 (100.0%) | 0.0%                   | 39.0%                |
| ref                   | 4   | 0 (0.0%)   | 0 (0.0%)   | 4 (100.0%) | 0.0%                   | 49.0%                |
| heading               | 7   | 0 (0.0%)   | 1 (14.3%)  | 6 (85.7%)  | 0.0%                   | 51.3%                |
| caption               | 1   | 1 (100.0%) | 0 (0.0%)   | 0 (0.0%)   | 20.7%                  | 79.3%                |
| sentence              | 37  | 3 (8.1%)   | 23 (62.2%) | 11 (29.7%) | 2.8%                   | 75.9%                |
| refusal               | 0   | –          | –          | –          | –                      | –                    |
| **math + cite + ref** | 12  | 1 (8.3%)   | 0 (0.0%)   | 11 (91.7%) | 1.5%                   | 24.2%                |
| **all**               | 59  | 7 (11.9%)  | 24 (40.7%) | 28 (47.5%) | 5.9%                   | 53.4%                |

Same piece:

| Kind                  | n   | correct    | wrong      | refused    | Wilson 95% LB, correct | Wilson 95% UB, wrong |
| --------------------- | --- | ---------- | ---------- | ---------- | ---------------------- | -------------------- |
| math                  | 2   | 1 (50.0%)  | 0 (0.0%)   | 1 (50.0%)  | 9.5%                   | 65.8%                |
| display               | 2   | 2 (100.0%) | 0 (0.0%)   | 0 (0.0%)   | 34.2%                  | 65.8%                |
| cite                  | 6   | 0 (0.0%)   | 0 (0.0%)   | 6 (100.0%) | 0.0%                   | 39.0%                |
| ref                   | 4   | 0 (0.0%)   | 0 (0.0%)   | 4 (100.0%) | 0.0%                   | 49.0%                |
| heading               | 7   | 0 (0.0%)   | 1 (14.3%)  | 6 (85.7%)  | 0.0%                   | 51.3%                |
| caption               | 1   | 1 (100.0%) | 0 (0.0%)   | 0 (0.0%)   | 20.7%                  | 79.3%                |
| sentence              | 37  | 3 (8.1%)   | 23 (62.2%) | 11 (29.7%) | 2.8%                   | 75.9%                |
| refusal               | 0   | –          | –          | –          | –                      | –                    |
| **math + cite + ref** | 12  | 1 (8.3%)   | 0 (0.0%)   | 11 (91.7%) | 1.5%                   | 24.2%                |
| **all**               | 59  | 7 (11.9%)  | 24 (40.7%) | 28 (47.5%) | 5.9%                   | 53.4%                |

Same marker points on the plain build (same piece):

| Kind                  | n   | correct    | wrong     | refused    | Wilson 95% LB, correct | Wilson 95% UB, wrong |
| --------------------- | --- | ---------- | --------- | ---------- | ---------------------- | -------------------- |
| math                  | 2   | 1 (50.0%)  | 0 (0.0%)  | 1 (50.0%)  | 9.5%                   | 65.8%                |
| display               | 2   | 2 (100.0%) | 0 (0.0%)  | 0 (0.0%)   | 34.2%                  | 65.8%                |
| cite                  | 6   | 6 (100.0%) | 0 (0.0%)  | 0 (0.0%)   | 61.0%                  | 39.0%                |
| ref                   | 4   | 3 (75.0%)  | 0 (0.0%)  | 1 (25.0%)  | 30.1%                  | 49.0%                |
| heading               | 7   | 0 (0.0%)   | 0 (0.0%)  | 7 (100.0%) | 0.0%                   | 35.4%                |
| caption               | 1   | 1 (100.0%) | 0 (0.0%)  | 0 (0.0%)   | 20.7%                  | 79.3%                |
| sentence              | 37  | 24 (64.9%) | 5 (13.5%) | 8 (21.6%)  | 48.8%                  | 28.0%                |
| refusal               | 0   | –          | –         | –          | –                      | –                    |
| **math + cite + ref** | 12  | 10 (83.3%) | 0 (0.0%)  | 2 (16.7%)  | 55.2%                  | 24.2%                |
| **all**               | 59  | 37 (62.7%) | 5 (8.5%)  | 17 (28.8%) | 50.0%                  | 18.4%                |

Held-out against tuning, hand labels, same piece: wrong 2.6% against 5.2%, refused 22.1% against 10.8%. On unseen classes and packages (acmart, cleveref, siunitx, subcaption) the resolver refuses more and is not wrong more often. That is the right way round, but it is two papers.

### All hand labels together (10 papers, 326 clicks, same piece)

The numbers the gate was applied to:

| Kind                  | n   | correct     | wrong     | refused    | Wilson 95% LB, correct | Wilson 95% UB, wrong |
| --------------------- | --- | ----------- | --------- | ---------- | ---------------------- | -------------------- |
| math                  | 40  | 27 (67.5%)  | 1 (2.5%)  | 12 (30.0%) | 52.0%                  | 12.9%                |
| display               | 20  | 12 (60.0%)  | 0 (0.0%)  | 8 (40.0%)  | 38.7%                  | 16.1%                |
| cite                  | 26  | 20 (76.9%)  | 0 (0.0%)  | 6 (23.1%)  | 57.9%                  | 12.9%                |
| ref                   | 19  | 13 (68.4%)  | 1 (5.3%)  | 5 (26.3%)  | 46.0%                  | 24.6%                |
| heading               | 27  | 27 (100.0%) | 0 (0.0%)  | 0 (0.0%)   | 87.5%                  | 12.5%                |
| caption               | 12  | 7 (58.3%)   | 0 (0.0%)  | 5 (41.7%)  | 32.0%                  | 24.2%                |
| sentence              | 132 | 111 (84.1%) | 13 (9.8%) | 8 (6.1%)   | 76.9%                  | 16.1%                |
| refusal               | 50  | 50 (100.0%) | 0 (0.0%)  | 0 (0.0%)   | 92.9%                  | 7.1%                 |
| **math + cite + ref** | 85  | 60 (70.6%)  | 2 (2.4%)  | 23 (27.1%) | 60.2%                  | 8.2%                 |
| **all**               | 326 | 267 (81.9%) | 15 (4.6%) | 44 (13.5%) | 77.4%                  | 7.5%                 |

## Layout diff

`eval.ts` compares the first and last word of every text line and reports **identical for all 10 papers** (8 tuning, 2 held-out). That check is too coarse. Comparing the position of every word (`pdftotext -bbox`) and every text item (pdf.js) between the plain and the marked PDF:

| Paper                  | words | words moved > 0.05 pt | largest shift                   | cause                                                                                                                                                            |
| ---------------------- | ----- | --------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| article-basic          | 302   | 0                     | 0                               |                                                                                                                                                                  |
| ams-multifile          | 266   | 161                   | 11.96 pt down, 4.27 pt sideways | everything after `\section{Main result}` (first line of an `\input` file) drops by one line of space; the line with `\emph{commute}` in a definition is respaced |
| ieee-multifile         | 424   | 18                    | 2.91 pt sideways                | `hour~\cite{knuth1984}`: the marker between `~` and `\cite` changes the space (cite package); pdf.js also splits that line into two items                        |
| real-biblatex-subfiles | 158   | 0                     | 0                               |                                                                                                                                                                  |
| real-elsevier          | 151   | 0                     | 0                               |                                                                                                                                                                  |
| real-llncs             | 137   | 0                     | 0                               |                                                                                                                                                                  |
| real-tikz              | 178   | 0                     | 0                               |                                                                                                                                                                  |
| real-xelatex           | 94    | 0                     | 0                               |                                                                                                                                                                  |
| real-acm (held-out)    | 199   | 16                    | 0.31 pt sideways                | both `\item` lines of an `itemize`                                                                                                                               |
| real-natbib (held-out) | 361   | 0                     | 0                               |                                                                                                                                                                  |

So: no line or page break changed in any paper, but **3 of 10 papers are not identical**, one of them by a full line of vertical space. "Every layout diff is empty" is false. All 20 builds (plain and marked) succeeded; no package broke with markers.

## Timings

One cold build per paper and mode, in the `paperweave-tex` container, same flags as `compile.ts` `sandbox()`. Single runs, so read them as rough.

|                              | plain       | marked                                                  |
| ---------------------------- | ----------- | ------------------------------------------------------- |
| latexmk, median of 10 papers | 2.28 s      | 2.78 s                                                  |
| latexmk, range               | 1.04–3.59 s | 1.20–4.79 s                                             |
| marked/plain per paper       |             | +0% (4 papers) to +49% (real-tikz); +30–33% on 5 others |

The extra time is an extra LaTeX pass: marker positions are written to the `.aux`, so latexmk sees it change and runs again (6 of 10 papers). From `summary.json` (16 tuning builds): docker start p50 113 ms, p95 132 ms; latexmk p50 1.62 s, p95 3.38 s; SyncTeX parse p50 0.4 ms, p95 2.2 ms; pdf.js text extraction p50 10 ms, p95 208 ms (the p95 is the first call, loading pdf.js). Resolver latency per click: p50 0.51 ms, p95 1.10 ms (490 clicks); held-out p50 0.61 ms, p95 1.92 ms (136 clicks). Click latency is not a constraint for either design.

## Failure classes

From the hand labels unless said otherwise. Offsets are byte offsets.

**1. Merged sentences (wrong; 7 of the 15 wrong answers).** The resolver's sentence boundary does not end a sentence when a comment or a command follows the full stop.

- `article-basic/main.tex`: `…types \cite{nicolaescu2016,shapiro2011}. % TODO: add a third citation` then `We call our prototype…`. Clicks in either sentence return both, `[613,839)` instead of `[613,733)` or `[763,839)`. This is the failing sandbox test.
- `ieee-multifile/sections/intro.tex`: `…and whitespace changes. % This is the problem statement; keep it short.` then `Reviewers then see a diff…`: returns `[149,393)` for both.
- `real-llncs/main.tex`: the last abstract sentence is returned with the following `\keywords{…}` attached, `[366,486)` instead of `[366,442)`.
- `ams-multifile/sections/prelim.tex`: a sentence is returned with the comment block after it.

The marker builder (`markers.ts`) finds the right boundaries in all of these, with the same parser. So this is a defect in `resolve.ts`'s own sentence logic, not a limit of the approach, and it is the cheapest thing to fix.

**2. Nested text returns the outer sentence (wrong; 6 of 15).**

- `real-xelatex/main.tex`: a German sentence inside `\foreignlanguage{german}{…}` and the sentence after it both return one span `[576,741)` (4 clicks).
- `real-acm/main.tex`: a click on the footnote text returns the sentence that contains the `\footnote{…}`, `[1539,1645)`, not the footnote's own sentence `[1574,1606)`.
- `real-natbib/main.tex`: same for a footnote that follows the full stop: the click on the footnote returns the previous sentence plus the footnote.

An edit box opened on the wrong, larger span is the harm the gate is about.

**3. Wrong atom (wrong; 2).**

- `ams-multifile`: a click on `S` (`$\Seq$`, a `\DeclareMathOperator`) returns `$\len(s)$`, another formula on the line.
- `ams-multifile`: a click on the `1.1` of `Definition~\ref{def:splice}` returns the whole sentence.

**4. Refusals on math, cite and ref (23 of 85 refused, 27%).** The resolver matches the clicked word against the words of the source line; macro output has no such word.

- Symbols from macros or Greek letters: `π` in `$\pi(T)$`, `θ` in `$\theta_i$`, `λ` from `\Rate`, `cos(` in a display: "word not on its source line".
- Author-year and prefixed citations: `\textcite{shapiro2011}` ("Shapiro et al. [1]"), `\autocite{lund21}` ("(Lund 2021)"), `\cite[Section~2]{…}`.
- cleveref: 4 of 5 `\cref`/`\Cref`/`\crefrange` clicks refused as "number or label rendering"; plain `\ref` numbers are also refused when no neighbouring word vouches for them.
- Display math: 8 of 20 refused, all on symbols or macro output (`π`, `δ`, `ϵ`, `≤`, `len(`, `cos(`, `λ`).

**5. Refusals on prose and captions that are editable (8 sentences, 5 captions).**

- `real-acm`: the abstract and the teaser caption are typeset by `\maketitle`, so SyncTeX points at that line: 5 clicks refused as "title block".
- `real-natbib`: sentences in `description` and `enumerate` items refused as "not a prose piece" (4); 2 of 3 captions in a `subfigure` figure refused the same way.
- `real-tikz`: the caption and the math inside `algorithm` refused, and a sentence with `\lstinline`.

**6. Exact span convention for headings and captions.** The resolver returns the argument (`Introduction`), the labels expect the command (`\section{Introduction}`): 27 of 27 headings and 7 of 7 resolved captions are "wrong" by exact span and right by same piece. This is a decision about what the edit box shows, not an accuracy problem.

## Production mapping

The plan's default was SyncTeX + parser, with a marker map "only if every layout diff is empty". Checked properly, the layout diffs are not all empty. The marker map was still evaluated, with a deliberately simple lookup: take the marker positions from the marked build, order them in reading order (page, column, line, x), and answer a click with the innermost piece whose start and end markers enclose it. Scored on the same 326 hand labels (clicks on the plain PDF):

| Kind                  | n   | correct     | wrong     | refused    | Wilson 95% LB, correct | Wilson 95% UB, wrong |
| --------------------- | --- | ----------- | --------- | ---------- | ---------------------- | -------------------- |
| math                  | 40  | 34 (85.0%)  | 0 (0.0%)  | 6 (15.0%)  | 70.9%                  | 8.8%                 |
| display               | 20  | 17 (85.0%)  | 0 (0.0%)  | 3 (15.0%)  | 64.0%                  | 16.1%                |
| cite                  | 26  | 26 (100.0%) | 0 (0.0%)  | 0 (0.0%)   | 87.1%                  | 12.9%                |
| ref                   | 19  | 13 (68.4%)  | 2 (10.5%) | 4 (21.1%)  | 46.0%                  | 31.4%                |
| heading               | 27  | 5 (18.5%)   | 1 (3.7%)  | 21 (77.8%) | 8.2%                   | 18.3%                |
| caption               | 12  | 5 (41.7%)   | 2 (16.7%) | 5 (41.7%)  | 19.3%                  | 44.8%                |
| sentence              | 132 | 117 (88.6%) | 4 (3.0%)  | 11 (8.3%)  | 82.1%                  | 7.5%                 |
| refusal               | 50  | 42 (84.0%)  | 8 (16.0%) | 0 (0.0%)   | 71.5%                  | 28.5%                |
| **math + cite + ref** | 85  | 73 (85.9%)  | 2 (2.4%)  | 10 (11.8%) | 76.9%                  | 8.2%                 |
| **all**               | 326 | 259 (79.4%) | 17 (5.2%) | 50 (15.3%) | 74.7%                  | 8.2%                 |

Side by side, same piece, all hand labels:

|                               | SyncTeX + parser                        | marker map (simple lookup)       |
| ----------------------------- | --------------------------------------- | -------------------------------- |
| overall wrong                 | 15/326 = 4.6%                           | 17/326 = 5.2%                    |
| prose                         | 111 correct, 13 wrong, 8 refused of 132 | 117 correct, 4 wrong, 11 refused |
| inline math, cite, display    | 59 correct, 1 wrong, 26 refused of 86   | 77 correct, 0 wrong, 9 refused   |
| ref                           | 13 correct, 1 wrong, 5 refused of 19    | 13 correct, 2 wrong, 4 refused   |
| heading                       | 27 correct of 27                        | 5 correct, 1 wrong, 21 refused   |
| caption                       | 7 correct, 0 wrong, 5 refused of 12     | 5 correct, 2 wrong, 5 refused    |
| clicks that should be refused | 50 of 50 refused                        | 42 refused, 8 answered           |

What this says about "exact per-piece boxes by construction":

- **It holds for atoms in running text.** Cite 26/26, inline math 34/40, display 17/20, no wrong answer. This is exactly where SyncTeX refuses most, because position markers do not care what a macro prints.
- **It does not hold as built for headings.** The start and end markers of a heading land on the same point at the heading's left edge, so there is no box: 21 of 27 heading clicks find nothing.
- **A marker interval is not a box.** Generated text inside a piece's interval is answered as that piece: section numbers, `Lemma 1.`, `Claim.`, `Definition 1.1.`, an `align` equation number, and floats that land inside a heading-to-paragraph interval (`TABLE I` and two captions answered as `\section{Evaluation}`). That is all 8 wrongly answered refusals and both wrong captions. The other 7 wrong answers: the 4 nested `\foreignlanguage` clicks (same answer as the SyncTeX resolver), 2 `\ref` clicks that fell just outside the ref's marker pair and got the sentence, and 1 run-in `\subsubsection*` heading answered as the sentence after it.
- **Coverage is the parser's coverage.** Only pieces the parser finds get markers: 140 of 148 hand-labelled pieces on tuning papers, 41 of 52 on held-out. Missing on held-out: footnote text, `description`/`enumerate` items, the acmart teaser caption, 2 of 3 subfigure captions, two `\cref`s inside those. Markers do not remove failure class 5.
- **Layout.** With a second, marked build, positions differ from the PDF the user sees in 3 of 10 papers. On `ams-multifile` they are a whole line off below one heading: 11 of its 32 clicks found nothing for that reason. Marking the normal build instead would make the displayed PDF differ from what the user's source produces, by up to a line here and by a page break in a longer paper. That is not acceptable for a tool whose output is the PDF.
- **Cost.** One more latexmk run per compile, median 2.8 s against 2.3 s cold, usually with one more LaTeX pass than the plain build. It can run after the visible PDF is delivered, so it delays edit affordances, not the preview.
- **Robustness.** 10 of 10 marked builds compiled, including acmart, IEEEtran, llncs, elsarticle, biblatex + subfiles, cleveref, siunitx, tikz/listings/algorithm2e and XeLaTeX with polyglossia. That is encouraging and thin: every paper is 1–3 pages with at most 5 custom macros. Markers inside arguments of user macros, in tables, and in fragile or expandable contexts are untested.

### Recommendation

**Keep SyncTeX + parser as the production mapping for what ships now: click jumps to source, no editing in the PDF. Do not mark the normal build. Do not build the edit feature on the SyncTeX resolver. If the feature is pursued, build it on a marker map from a second, background, marked build, limited at first to `\cite`, inline math and display math, and only after it passes this gate on a larger corpus.**

Why this split: the two approaches fail in opposite places. SyncTeX + parser is right about headings and refusals and weak on macro output; markers are right about macro output and wrong about headings and generated text. For jumping, refusing is cheap, so SyncTeX is enough. For editing, the only kinds with a measured path to "never wrong" are the marker-located atoms (0 wrong of 86, upper bound 4.3%: promising, not proven).

What the MVP would look like, if pursued:

1. Compile as today and show that PDF. Then run a second, marked build in the background (1–5 s here).
2. Accept the marker map for a page only if every text item on it is at the same position (within 0.05 pt) in both PDFs. Otherwise that page stays jump-to-source. On this corpus that keeps 7 of 10 papers in full; the comparison costs about 10–25 ms per PDF.
3. Offer in-place editing only for `\cite`, inline math and display math, and only when the click is inside a marker pair on one line and the text under the click is not a generated number. Everything else, including prose, headings, captions and refs, jumps to source through the existing resolver.
4. Before shipping: fix the three layout causes found (heading in vertical mode at the start of an input file, marker between `~` and `\cite`, marker after `\item`), re-run with strict layout comparison, and label enough clicks to make the gate decidable: at least 381 per shipped kind with zero wrong, on papers of realistic length (10+ pages, two columns, floats, user macros).

Separately, and worth doing whatever is decided: fix sentence boundaries in `resolve.ts` (class 1) by using the same piece list as `markers.ts`. It removes 7 of the 15 wrong answers and makes jump-to-source selections correct; it does not on its own bring prose near 95%.

### Does the no-go apply to the resolver or the feature?

To the resolver as an edit target: firmly, on the gate's own rule. To the feature: it is a "not yet". Nothing measured here clears the gate by any route, and the corpus is too small to clear it even with a perfect resolver. The feature is not shown to be infeasible: the marker route has zero observed errors on three kinds, known and specific defects elsewhere, and a moderate build cost. The honest next step is the bounded one in point 4, with the stop rule applied again to its result.

## Held-out labels

`research/pdf-edit/labels/heldout/real-acm.json` (28 clicks) and `real-natbib.json` (49 clicks), in the format of `research/pdf-edit/labels/README.md`. Each piece's source text and each click's target word were written by hand in `gen.mjs`; the script only looks up byte offsets and word boxes (`pdftotext -bbox`), and fails on any ambiguous word or source text. All points were drawn on the rendered pages and checked by eye. Judgement calls: a sentence that contains a `\footnote` is labelled with the footnote inside it; footnote text is labelled as its own sentence; clicks on cleveref output (`Eq. (1)`, `Figures 1a`) are `ref` points for the whole command; `\SI`/`\num`, the title, `\item[…]` labels and the `$y$` nested in `\text{…}` were not labelled.

## What was run

| Command                                                                                                                                                                           | Result                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node scripts/pdf-edit/eval.ts --papers real-acm,real-natbib`, run from a scratch working directory holding `corpus.json`, the two held-out label files and a link to `fixtures/` | 4 builds succeeded; `real-acm.json` and `real-natbib.json` copied to `research/pdf-edit/results/`. Run from scratch because `eval.ts` always rewrites `summary.json`, `report.md` and `builds/`, which belong to another node; those were not touched |
| `node research/pdf-edit/labels/heldout/gen.mjs <repo> <builds> <out>`                                                                                                             | 28 + 49 label points                                                                                                                                                                                                                                  |
| `HELD_RESULTS=… node research/pdf-edit/labels/heldout/analyze.ts …`                                                                                                               | all tables above; re-running the labels reproduces `eval.ts`'s scores for all 10 papers; strict layout comparison; marker-map lookup; marker points on the plain build                                                                                |
| `pdftotext -bbox` on both PDFs of each paper                                                                                                                                      | word-level layout table                                                                                                                                                                                                                               |

Not done: no code was changed, so the two measurement defects and the failing sandbox test (`resolve.sandbox.test.ts`, 3 merged sentences) remain. `research/pdf-edit/results/summary.json` and `report.md` still describe the 8 tuning papers only and still say "Layouts identical: 8/8".

Rerun everything in this report:

```
sh research/pdf-edit/labels/heldout/rerun.sh
```
