# Pages roadmap, reordered: the product works first

**Decided 4 December 2026 by the owner.** After the G1 persona run (`gates/G1.md`), the owner chose to reorder the plan so that Pages works properly for a researcher writing a real paper, alone and then with co-authors, before it takes on a second layout, other classes or other languages.

This supersedes the milestone order in the original task graph (M2 = IEEE two columns, M3 = whole paper and together, M4 = classes and engines). The tasks themselves are unchanged; only their order and gates move.

## Why

All five writing personas in the G1 run said "not yet". The causes were not missing breadth:

- toolbar inserts landed in the wrong place;
- the status said "Matches the PDF" while blocks overlapped;
- a co-author collision dropped an edit under "All edits saved";
- the parts every real paper has (theorems, figures, tables, footnotes, the title) were drawn as raw slabs.

A one-column `article` with those parts has to work, and be trusted, before two columns or a second engine are worth building.

## The order

### M1: finish G1. Writing is trustworthy.

| Group | Tasks                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| First | **G1-F6** inserts at the caret, **G1-F7** an honest status, **G1-F9** co-editing truth. All three are in progress.                                                                                                                                                                                                                                                                                                                         |
| Then  | G1-F11 literal Find/Replace in Source, G1-F12 the caret stays in the text, G1-F8 unsupported parts take their PDF room, G1-F10 `$…$` and `\` habits, G1-F14 the PDF overlay scrolls and opens at the caret, G1-F15 the page's furniture.                                                                                                                                                                                                   |
| Again | After the second persona run (5 Dec), G1 held: G1-F16 picture blocks behave like blocks, G1-F17 the caret has a place after every hand-off, G1-F18 faces and widths that match the PDF, G1-F19 the conflict choice shows both sides, G1-F20 typed LaTeX is never escaped silently, G1-F21 copy and paste keep what the page made, G1-F22 pages break where the PDF breaks, G1-F23 a key costs the same on a long paper. See `gates/G1.md`. |
| Third | After the third persona run (6 Dec), G1 held: G1-F24 typed LaTeX saves the bytes typed, G1-F25 keys go where the caret is, G1-F26 a picture never covers text in every state, G1-F27 maths and macros at the PDF's size and face, G1-F28 the caret stays on screen, G1-F29 tables and figures without false alarms, G1-F30 proposals from Pages anchor at the selection, G1-F31 whole words and honest messages. See `gates/G1.md`.        |
| Gate  | **G1**: a fourth persona run by the same six personas, plus the fidelity suite and the gate test (already required in CI).                                                                                                                                                                                                                                                                                                                 |

**G1-F13 moves to M4.** It covers live breaking closer to TeX and a calmer settle. The settled page is already exact, to within 0.012 pt. G1's bar of ≥ 85% of live paragraphs matching TeX moves with it to G4.

### M2: real one-column papers.

| Task      | What                                                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P32       | Theorems and proofs: learned head style, body as prose, end mark                                                                                        |
| P29a, P29 | Figures: floats with caption and content as pieces; the picture at the build's size, the caption as prose                                               |
| P30       | Tables: a real table in the class's style, with cells edited in place                                                                                   |
| P27, P15c | Footnotes: editable, at the foot of the column                                                                                                          |
| P20a, P20 | Title, authors, abstract and keywords, edited in place                                                                                                  |
| P28       | Nested lists and custom item labels                                                                                                                     |
| P52       | The reference list as printed, each entry linked to its record                                                                                          |
| Gate      | **G2: real one-column papers.** The fidelity suite on one-column papers that use all of the above (corpus papers plus new fixtures), and a persona run. |

### M3: everyday basics, alone and together.

| Task           | What                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| P36a, P36, P37 | Multi-file papers: one sync connection, the paper as one document, selection and deletion across files |
| P35            | Paste from Word and the web                                                                            |
| —              | Comment on a selection from Pages: a small fix found in the G1 run, until P39                          |
| P39            | Comments in the margin                                                                                 |
| P40            | Suggestions inline                                                                                     |
| P38            | Co-authors' carets and selections on the page                                                          |
| P33, P34       | The rest of custom macros; source comments and labels as margin items, and the paper setup strip       |
| P44, P56a      | Accessibility pass; screen readers (NVDA, VoiceOver)                                                   |
| Gate           | **G3: together on the page.**                                                                          |

### M4: two columns and other classes.

| Task          | What                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------- |
| P15b, P47     | Several columns, a title block across them, floats; the IEEEtran fidelity pass                      |
| P48, P49, P50 | acmart and `microtype` in the breaker; amsart; papers with their own class (the "approximate" note) |
| P11, P08b     | Block markers; font service v2                                                                      |
| G1-F13        | Live breaking closer to TeX; a calmer settle                                                        |
| Gate          | **G4: two columns and other classes.** Includes the live-agreement bar moved from G1.               |

### M5: Pages by default.

P57 docs, **G5** Pages by default, P53, **G6** remove the old visual view (one release as a setting first, per D8), P54.

### Deferred: other languages and extras. Not scheduled; revisited after M5.

| Task      | What                                                                                                      |
| --------- | --------------------------------------------------------------------------------------------------------- |
| P46, P56b | Input methods and composition: Japanese and Chinese IMEs                                                  |
| P51       | XeLaTeX and LuaLaTeX: OpenType fonts, mainly needed for non-Latin scripts                                 |
| P42       | Spelling and grammar marks on the page. The checker itself keeps working in the source and review drawer. |
| P41       | The Assistant on the page                                                                                 |

P56 is split. Its screen-reader half (P56a) moves to M3. Its input-method half (P56b) is deferred.

## What does not change

- **Standing orders.** Gates are decided on the evidence with a note in `gates/`. Sign-offs follow the same rules. Batches stay at about four open PRs. Every random failure on `main` gets a root-cause fix.
- **The decisions.** D1 to D10 stand. D1 (tex as the default breaker) was confirmed again by the personas, four to one.
- **Behind the switch.** Everything stays behind `PAGES` until G5.
