# PaperWeave design: printed matter

Pages shows a paper as the sheet it will print as. Everything outside Pages is printed matter too:
a screen is a sheet of paper on the desk, set in the paper's own type, with a LaTeX article's
furniture. If a screen could belong to another product, it is wrong.

The references are a LaTeX article as Pages draws it (Latin Modern, the title block, `\section`
heads, `\tableofcontents` leaders, `booktabs` tables), a journal's front matter, and a form printed
on paper with blanks to fill in.

The reference screen is the papers list (`app/projects`, `app/next/papers.css`). Match it.

## Two kinds of thing

- **Printed matter** is what a screen says: titles, names of papers and files, reading text, tables,
  dates. It is set in Latin Modern, in ink, on a sheet.
- **Instruments** are what a person presses: buttons, menus, tabs, fields in a toolbar, tooltips.
  They are small, in the sans face (Atkinson Hyperlegible Next), with a 6 px radius.

Never set an instrument in Latin Modern, and never set a title in the sans face.

## Type

| Class              | Face and size                                 | Use                                          |
| ------------------ | --------------------------------------------- | -------------------------------------------- |
| `sheet-title`      | Latin Modern 17, 32 to 46 px, weight 400      | The one title of a sheet                     |
| `sheet-section`    | Latin Modern 12 bold, 23 px                   | A section of a sheet, as `\section`          |
| `sheet-subsection` | Latin Modern 12 bold, 19 px                   | A lesser heading                             |
| `sheet-entry`      | Latin Modern 12, 21 px                        | The name of a thing in a list                |
| `sheet-text`       | Latin Modern 12, 19 px on 1.5, 34 rem measure | Reading text                                 |
| `caps`             | Latin Modern caps and small caps, tracked     | Column heads, roles, labels of blanks        |
| `sheet-note`       | Sans, 13 px, muted                            | A note under or beside something             |
| (default)          | Sans, 14 px                                   | Instruments                                  |

- Tailwind: `font-roman`, `font-titling`, `font-caps`; the classes above are in `next/sheet.css`.
- Latin Modern has a small x-height: never set it under 17 px.
- Titles are weight 400. Bold is for `sheet-section` and `sheet-subsection` only.
- Small capitals come from the small-caps cut (`caps`); write the text in lower case. No all-caps
  sans labels, no tracked-out eyebrows.
- Figures in a column: `figures` (tabular, lining).
- Sentence case. No em dash or en dash in visible text: use a comma, a colon or two sentences.

## Colour

Ink on paper. Colour only ever means that someone marked something.

- `--pw-ink` (`bg-ink`, `text-ink-on`): the primary button, rules, the focus ring, the current view.
- `--pw-sheet` (`bg-sheet`): the sheet. White in light; `#1a1f1c` in dark.
- `--desk`: the ground a sheet lies on, the same one Pages uses.
- `--muted-foreground`: secondary text. `--border`: hairlines. `--line-strong`: the rule of a blank.
- Marks, and nothing else, carry a hue: the four review kinds (`--comment`, `--proposal`,
  `--finding`, `--model`), `--ok`, `--destructive`, and the writer's own caret and selection in the
  editor (`--primary`). Do not use `--primary`, `--accent` or any indigo, lavender or blue for a
  button, a link, a callout, a badge, a tab or a background outside the editor's text.
- A link on a sheet is ink with a thin underline (`sheet-link`), not a colour.
- No tinted callout boxes. A notice is a line of text with a 2 px rule at its left in the mark's
  colour when it reports a problem; otherwise it is plain text.

## Space and shape

- A sheet has a page's margins: `sheet` (56 rem), `sheet-narrow` (30 rem, a slip: one question, a
  sign-in), `sheet-wide` (68 rem, holds a table). Its padding is in the class.
- Paper has square corners: sheets, dialogs, tables, blanks: radius 0. Instruments: 6 px. Nothing
  larger. No pills except a review count.
- One shadow: `shadow-sheet`, for a sheet on the desk and a dialog. Menus keep `shadow-lift`.
  Nothing else casts a shadow. No cards: do not put a border and a background round a group.
- Hierarchy comes from size, measure and rules. A screen has one title, then at most two levels.
  Do not stack sections of equal weight: the first thing a person came for is large and first; what
  is rarely used is small, set after it, or behind a disclosure.
- Space on a 4 px grid. Between sections of a sheet: 3 rem. Between a heading and its text: 0.75 rem.

## Parts

- **Buttons** (`ui/button`): `default` is ink, filled: one to a screen, and it is the thing the
  screen is for. Everything else is `link` (ink, underlined), `ghost` (icons, toolbars) or `outline`
  (a hairline: Cancel in a dialog). `destructive` is red text. No icon before a button's label
  unless the button is in a toolbar. Press: `scale(0.98)`.
- **Tables**: ruled as `booktabs` rules them. A 1.5 px ink rule above and below, a 1 px lighter rule
  under the head, none between rows or columns, no zebra, no cell backgrounds. Heads in `caps`.
  Names in `sheet-entry`; numbers and dates right-aligned in `figures`.
- **Lists of things with a value at the end** (a paper and when it changed, a file and its size):
  leaders (`leaders-after`) from the name.
- **Forms**: a field is a blank, a ruled line (`blank`, or `blanks` on the form), with its label
  above in `caps`. Label above, help under, error under in the finding colour. A form is not in a
  box. Settings are sentences with a blank or a choice in them, or a short list; never a grid of
  label and field rows.
- **Dialogs** (`ui/dialog`): a small sheet. Square, `shadow-sheet`, the title in `font-roman` bold,
  blanks inside, the actions at the right of the foot with no band behind them.
- **Menus, tooltips, tabs**: instruments. Sans, 6 px, a hairline, `shadow-lift`.
- **Empty states**: said as text on the sheet, under the heavy rule, with the one thing to do.
  No illustration, no icon in a circle, no centred card.
- **The bar** (`AppBar` with `desk-bar`): on the desk, no band and no rule. The word PaperWeave is
  set in Latin Modern.

## Motion

Only `app/next/motion.css`. On opening: opacity, `scale` from 0.98, `translate` of 4 px at most,
180 ms, `--ease-pw`. Hover and press: 120 ms, colour and `scale` only, hover behind
`@media (hover: hover) and (pointer: fine)`. Nothing on a keystroke, a scroll or a page load;
nothing in the editor or the caret path. Reduced motion turns it all off.

## Dark

The same sheet at night: a `#1a1f1c` sheet on the `#0c0f0d` desk, ink `#e8ece9`. The primary button
is light with dark text. The paper in Pages stays white. Check every screen in both.

## Phone

Under 40 rem the sheet is the screen: full width, no shadow, no desk round it. Tables become two
lines to a row (the name, then the rest); leaders go. Touch targets are 40 px. Nothing scrolls
sideways.

## Bans

Centred hero. Gradient, glow, blur, glass. Feature cards with an icon. Icon in a circle. Card with
a border and a shadow. Tinted callout. Filled coloured button. Pill badge as decoration. All-caps
sans label. Numbered eyebrows. Stat tiles. Label and field settings grid. Emoji. Stock images.
`rounded-lg` or larger on anything printed. A second filled button on a screen.

## Out of scope

`apps/web/lib/pages/**`, the `.pg-galley` page, CodeMirror and the caret are never restyled.
