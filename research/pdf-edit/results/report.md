NO-GO for edit in the PDF: sentence-boundary errors remain.

Convention difference: exact requires identical byte spans; samePiece also accepts the whole heading/caption argument within its command span and sentence spans differing solely in boundary whitespace. Both scores are shown. Merged or split sentences receive no credit.

Counts below are correct/wrong/refused. Exact before → after:

| Kind | Before | After |
| --- | --- | --- |
| math | 43/2/22 | 43/2/22 |
| display | 12/0/10 | 12/0/10 |
| cite | 14/0/18 | 14/0/18 |
| ref | 11/2/15 | 11/2/15 |
| heading | 0/23/36 | 0/23/36 |
| caption | 5/6/1 | 5/6/1 |
| sentence | 118/81/34 | 118/81/34 |
| refusal | 37/0/0 | 37/0/0 |

Pooled:

| Kind | Exact C/W/R | Same-piece C/W/R |
| --- | --- | --- |
| math | 43/2/22 | 43/2/22 |
| display | 12/0/10 | 12/0/10 |
| cite | 14/0/18 | 14/0/18 |
| ref | 11/2/15 | 11/2/15 |
| heading | 0/23/36 | 22/1/36 |
| caption | 5/6/1 | 11/0/1 |
| sentence | 118/81/34 | 118/81/34 |
| refusal | 37/0/0 | 37/0/0 |

article-basic:

| Kind | Exact C/W/R | Same-piece C/W/R |
| --- | --- | --- |
| math | 6/0/2 | 6/0/2 |
| display | 4/0/0 | 4/0/0 |
| cite | 3/0/2 | 3/0/2 |
| ref | 3/0/5 | 3/0/5 |
| heading | 0/2/5 | 2/0/5 |
| caption | 1/2/0 | 3/0/0 |
| sentence | 15/14/6 | 15/14/6 |
| refusal | 5/0/0 | 5/0/0 |

ams-multifile:

| Kind | Exact C/W/R | Same-piece C/W/R |
| --- | --- | --- |
| math | 7/2/7 | 7/2/7 |
| display | 2/0/2 | 2/0/2 |
| cite | 0/0/5 | 0/0/5 |
| ref | 2/1/2 | 2/1/2 |
| heading | 0/2/3 | 2/0/3 |
| caption | 0/0/0 | 0/0/0 |
| sentence | 14/4/11 | 14/4/11 |
| refusal | 4/0/0 | 4/0/0 |

ieee-multifile:

| Kind | Exact C/W/R | Same-piece C/W/R |
| --- | --- | --- |
| math | 7/0/2 | 7/0/2 |
| display | 0/0/5 | 0/0/5 |
| cite | 3/0/1 | 3/0/1 |
| ref | 3/0/6 | 3/0/6 |
| heading | 0/2/9 | 2/0/9 |
| caption | 2/2/0 | 4/0/0 |
| sentence | 18/26/13 | 18/26/13 |
| refusal | 4/0/0 | 4/0/0 |

real-biblatex-subfiles:

| Kind | Exact C/W/R | Same-piece C/W/R |
| --- | --- | --- |
| math | 7/0/2 | 7/0/2 |
| display | 2/0/2 | 2/0/2 |
| cite | 2/0/8 | 2/0/8 |
| ref | 0/0/0 | 0/0/0 |
| heading | 0/4/4 | 3/1/4 |
| caption | 0/0/0 | 0/0/0 |
| sentence | 13/10/0 | 13/10/0 |
| refusal | 5/0/0 | 5/0/0 |

real-elsevier:

| Kind | Exact C/W/R | Same-piece C/W/R |
| --- | --- | --- |
| math | 5/0/0 | 5/0/0 |
| display | 4/0/1 | 4/0/1 |
| cite | 3/0/1 | 3/0/1 |
| ref | 0/0/0 | 0/0/0 |
| heading | 0/5/3 | 5/0/3 |
| caption | 0/0/0 | 0/0/0 |
| sentence | 15/8/0 | 15/8/0 |
| refusal | 5/0/0 | 5/0/0 |

real-llncs:

| Kind | Exact C/W/R | Same-piece C/W/R |
| --- | --- | --- |
| math | 6/0/0 | 6/0/0 |
| display | 0/0/0 | 0/0/0 |
| cite | 3/0/1 | 3/0/1 |
| ref | 0/0/0 | 0/0/0 |
| heading | 0/3/3 | 3/0/3 |
| caption | 0/0/0 | 0/0/0 |
| sentence | 14/8/3 | 14/8/3 |
| refusal | 5/0/0 | 5/0/0 |

real-tikz:

| Kind | Exact C/W/R | Same-piece C/W/R |
| --- | --- | --- |
| math | 0/0/5 | 0/0/5 |
| display | 0/0/0 | 0/0/0 |
| cite | 0/0/0 | 0/0/0 |
| ref | 3/1/2 | 3/1/2 |
| heading | 0/3/5 | 3/0/5 |
| caption | 2/2/1 | 4/0/1 |
| sentence | 15/3/1 | 15/3/1 |
| refusal | 5/0/0 | 5/0/0 |

real-xelatex:

| Kind | Exact C/W/R | Same-piece C/W/R |
| --- | --- | --- |
| math | 5/0/4 | 5/0/4 |
| display | 0/0/0 | 0/0/0 |
| cite | 0/0/0 | 0/0/0 |
| ref | 0/0/0 | 0/0/0 |
| heading | 0/2/4 | 2/0/4 |
| caption | 0/0/0 | 0/0/0 |
| sentence | 14/8/0 | 14/8/0 |
| refusal | 4/0/0 | 4/0/0 |

Builds: 8/8 papers succeeded in both modes. Layouts identical: 8/8. Held-out papers were not read. Summary includes per-kind Wilson bounds, per-paper floors, layout differences and timing p50/p95. Paper JSON files separate hand labels and marker points. Observations are correlated; binomial intervals are descriptive.

The unchanged sandbox test fails on three sentence spans: expected 613:733 (two clicks) or 763:839; actual 613:839. No assertion was loosened.

Commands and outcomes: checks.json; full evaluation output: eval-output.txt; sandbox output: sandbox-test.txt. Docker arguments and logs: builds/<paper>/<mode>/command.json and build-output.txt. An initial restricted run could not access Docker; the full evaluation was rerun with Docker access.

Rerun: node scripts/pdf-edit/eval.ts && SANDBOX=1 ./node_modules/.bin/vitest run packages/latex/src/resolve.sandbox.test.ts
