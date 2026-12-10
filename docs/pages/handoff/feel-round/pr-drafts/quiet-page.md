## What you will notice

The page area now shows only the page, as a PDF does. Nothing Pages says sits on or above the sheet any more:

- "Your text is ahead of the PDF", "Approximate: N parts…", "Pages: matches the PDF" and the error line are one quiet line at the right end of the toolbar row, after a small dot. The dot is green when the pages match the PDF, amber while they are approximate, ahead or stuck, and red when the build failed. It has a ring when there is a note to read.
- Clicking the dot (or the line) opens the details under the row: the notes ("This paper is shown alone", the paper's look), the list of parts not yet drawn as in the PDF (each still a button that goes to its part), the build error with "Show line", and the setup strip. Escape or a click elsewhere closes it.
- The small marks in the margin for things a PDF does not print now show only when you hover them, reach them with the keyboard, or select their block. On two columns they sit in the gap between the columns, sized to fit it, so they no longer cover the ends of the left column's lines.
- The blue box round the title while you type in it is gone.
- Pages no longer tells you to reload. A line the browser hides is still found; it is kept on the view as `data-hidden` (with `data-cover`, the count) for tests and tools, and never shown as a status.

DESIGN.md D7 now says this: "notes leave the sheet; one indicator stays outside the sheet".

## Cause

On main every note was drawn in or over the page area:

- `apps/web/lib/pages/PagesView.ts:204` made a `.pages-bar` inside the pages' scroll area, and `apps/web/app/next/pages-view.css:317-318` made it `position: sticky`, so it floated over the top of the sheet. `apps/web/lib/pages/features/settle.ts:606` (`statusLine`) put the status, the "N parts" button (`.pg-which`), the parts list and the error into it.
- `PagesView.ts:522` and `:600` put the notes ("shown alone", the paper's look) above the first sheet with `host.prepend(note)`.
- `apps/web/lib/pages/features/pageone.ts:69` put the setup strip above the sheet with `env.root.before(u.strip)`.
- `apps/web/lib/pages/nodes/unprinted.ts:65` drew every mark at `opacity:.85`, 30px left of its block, which on two columns is on top of the left column's text.
- `apps/web/lib/pages/nodes/title.ts:285` drew a focus box round the title.
- `apps/web/lib/pages/covered.ts:113` ended the hidden-line message with "Reload the page to see it", and `settle.ts` showed it as the status.

## Fix

- `FileEditor.tsx` gives the toolbar a slot (`.pages-slot`) and passes it to `PagesView`. `PagesView` puts its bar there: the said message, the dot, the status line and a details popover (`.pg-details`). Notes, the parts list, the error and the setup strip all go into the details. With no slot (unit tests, other hosts) the bar stays where it was.
- `settle.ts` builds the status line after the dot and the list and error inside the details; `.pg-which` is gone because the dot opens the list.
- `covered.ts` / `honest.ts`: the "covered" state is gone; the detector still runs and `settle.ts` writes what it finds to `data-hidden` / `data-cover` on the view. The words no longer ask anyone to reload.
- `unprinted.ts`: marks are hidden until hover, keyboard focus or selection, and placed by `--pg-mark-x` / `--pg-mark-size` (in the column gap on more than one column).
- `Toolbar.tsx`: buttons inside `[data-toolbar-apart]` (the details) are left out of the toolbar's arrow-key order and its one-row fit.
- `stuck.ts`: when the bar is in the toolbar row it no longer takes room from the pages.
- New CSS is in `apps/web/app/next/toolbar.css`.

Files owned by other steps, smallest change only:

- none of paper-spacing's, line-fit's (`lines.ts`, `lib/pages/settle.ts`, `pages-view.css`), bib-fit's or printed-inline's files were changed. `pages-view.css` still has the old sticky-bar and `.pg-which` rules; nothing uses them now, and removing them is left to line-fit's owner.
- `apps/web/app/next/next.css` says nobody else edits it, so the new rules went into `toolbar.css`.

## Evidence

Failing on main, passing here:

- `tests/e2e/pages-quiet.spec.ts`:
  - "the page area shows only the page; what Pages says is one indicator in the toolbar row" failed on main: the page area held the status "A line is hidden on page 1…", the setup strip and 4 marks. It passes here. It also checks that the indicator still says the old states, and that the detector still marks a hidden line (`data-hidden`).
  - "a poor look is said in the indicator's details, in its words, not above the page" failed on main: the page area held the note, the status, the "2 parts" button and the setup strip. It passes here.
- `apps/web/lib/pages/covered.test.ts`: 3 of 13 fail on main (reload wording, the covered state); 13 pass here.
- `pages-feel` criterion 7 now counts marks that can be seen, notes, strips and the status over the sheet; criterion 2 counts the view's own sticky bar.

Feel numbers (main is measured with the stricter recorder of this PR):

| paper                         | criterion                    | main                       | baseline | this branch |
| ----------------------------- | ---------------------------- | -------------------------- | -------- | ----------- |
| article fixture               | 7 (not printed by a PDF)     | 1 (the status over page 2) | 0        | 0           |
| two-column fixture            | 2 (lines covered or clipped) | 30                         | 22       | 22          |
| two-column fixture            | 7                            | 31                         | 23       | 23          |
| real kit (local, not in repo) | 2                            | 38                         | 22       | **12**      |
| real kit                      | 7                            | 498                        | 320      | 320         |

Every other criterion is equal to the baseline on all three papers. The kit's baseline for criterion 2 is lowered from 22 to 12 in this PR.

Specs run on this branch (slot G, CI=1, one worker, no retries):

SPECS_RUN

Also clean: `pnpm lint`, `pnpm typecheck`, `vitest apps/web/lib/pages` (50 files, 527 tests), `vitest scripts/pages` (37 tests).

## Not checked

- Comments (`nodes/comment.ts`) were not changed; they are still drawn where they were.
- At very narrow widths (400% zoom) the toolbar is not sticky, so the status line scrolls away with it. It is still in the toolbar, not on the page.
- When the row is tight the status line is cut short with "…"; the whole text is in its title and in the details.
- In Pages mode the End key in the toolbar now lands on the dot, not on "Show in PDF".
- Not checked with a screen reader.

## Left open

- The old `.pages-bar` sticky and `.pg-which` rules in `pages-view.css` can be deleted by its owner.
- Comments drawn outside the sheet's text area.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01HtDHS7V1DAi51eUioSkWG3
