# PaperWeave design system: the desk and the page

PaperWeave is a typesetter's tool. The paper is the hero; everything around it is a quiet, exact
instrument. Academic, typographic, calm. If a screen could belong to any SaaS product, it is wrong.

Tokens live in `apps/web/app/next.css` and apply inside `<main data-ui="next">`. Components live in
`apps/web/components/ui/*`. Pages (`lib/pages/**`, `.pg-galley`, the editor surfaces) is out of
scope: never restyle it.

## Type

Three faces, self-hosted (`app/fonts`): **Literata** for display and headings (`font-heading`,
also `font-display`), **Atkinson Hyperlegible Next** for UI (`font-sans`, the default),
**Atkinson Hyperlegible Mono** for file names and code (`font-mono`).

One scale. Each step is a Tailwind class and a variable; the class sets size, line height and
tracking. Pick the family yourself.

| Class            | Variable          | Size / line | Use                                      |
| ---------------- | ----------------- | ----------- | ---------------------------------------- |
| `text-caption`   | `--text-caption`  | 12 / 16     | Tags, tooltips, menu labels, footnotes   |
| `text-small`     | `--text-small`    | 13 / 18     | Secondary lines, meta, help under fields |
| `text-body`      | `--text-body`     | 14 / 20     | The base: UI text, buttons, fields       |
| `text-lead`      | `--text-lead`     | 16 / 24     | Reading text, card titles, intros        |
| `text-heading`   | `--text-heading`  | 20 / 26     | Section headings, dialog titles          |
| `text-title`     | `--text-title`    | 24 / 30     | Page titles ("Your papers")              |
| `text-headline`  | `--text-headline` | 32 / 38     | Signed-out page headings (650)           |
| `text-display`   | `--text-display`  | 44 / 48     | The one landing headline (650)           |

- Headings: `font-heading text-title font-semibold`. Display and headline carry weight 650.
- Weights 400 and 600 only (`font-normal`, `font-semibold`); 650 for display and headline.
- Numbers that line up (counts, dates, sizes): `tabular-nums`.
- Reading text stops at the measure: `max-w-measure` (66ch) or `max-width: var(--container-measure)`.
- Sentence case everywhere. No all-caps, no tracked-out labels.

## Space

A 4 px grid. Tailwind's steps are already on it (`p-1` 4 px, `p-2` 8, `p-4` 16). Use steps 1, 2, 3,
4, 6, 8, 12, 16. In plain CSS: `--space-1` (4) `--space-2` (8) `--space-3` (12) `--space-4` (16)
`--space-6` (24) `--space-8` (32) `--space-12` (48) `--space-16` (64).

## Colour

Cool green-grey neutrals and one ink-indigo accent. All existing names keep working.

- Surfaces: `--background` (the chrome), `--card` / `--popover` (sheets, white in light),
  `--desk` (behind the paper), `--muted` (quiet fill), `--paper` stays white in dark mode too.
- Text: `--foreground`, `--muted-foreground` for secondary text.
- Accent: `--primary` (`#3b46c4`, dark `#9aa2f5`) and its wash `--accent` /
  `--accent-foreground`. Use indigo **only** for the primary action, focus, selection and the
  current place (the open paper, the current tab). Never for decoration, icons or headings.
- Lines: `--hairline` (= `--border`) divides content; `--hairline-strong` (= `--line-strong`,
  `--input`) edges a control. Always 1 px.
- Status: `--ok`, `--destructive`, and the review kinds `--comment`, `--proposal`, `--finding`,
  `--model` with their `-line` and `-wash`. Colour is never the only sign: add words or an icon.

## Shape and depth

- Radius: `--radius-control` 6 px (`rounded-md`: buttons, fields), `--radius-panel` 8 px
  (`rounded-lg`: cards, menus, panels), `--radius-dialog` 10 px (`rounded-xl`: dialogs).
  `rounded-2xl` and larger are held at 10 px. `rounded-full` only for small status tags.
- Flat surfaces: a 1 px hairline, no shadow. Two shadows exist:
  `shadow-lift` (menus, popovers, dialogs) and `--shadow-paper` / `--pw-shadow-paper` (the page on
  the desk, nothing else). `--shadow-rest` belongs to the paper and PDF sheets; do not use it on new
  surfaces.
- Focus: `--focus-ring` (2 px solid `--ring`) at `--focus-ring-offset` (2 px). It is global
  (`:focus-visible` in next.css); do not add `ring-*` or `outline-none`.

## Components (`components/ui`)

- `Button`: `default` (primary, indigo, one per view), `secondary` / `outline` (hairline),
  `ghost` (toolbars, quiet actions), `destructive` (red text and hairline), `link`. 32 px tall
  (`sm` 28), 40 px on coarse pointers. Weight 600. Icon buttons in menus always have a label.
- `Input`, `Textarea`, `NativeSelect`: hairline, stronger on hover, indigo edge and the ring on
  focus, a muted fill when disabled.
- `Card`: flat, 8 px, hairline. For things a person acts on; a page section is a ruled heading.
- `Dialog`: 10 px, the lift shadow, 24 px inside, `DialogTitle` in Literata at 20 px.
- `DropdownMenu`, `Tooltip`: 8 px menu with 4 px items; tooltip on the caption size, no shadow.
- `Badge`: small status tags only. `Separator`: the hairline.

## States

Every surface designs its empty, loading, error and disabled states. Empty says what to do next.
Errors say what happened and how to fix it, without apology. Loading uses page-shaped placeholders
(grey blocks in the shape of the content), never a shimmer. Disabled is a faint muted fill at 60 % opacity plus a reason
nearby when it isn't obvious.

## Motion

Only `app/next/motion.css`: on opening, with opacity, scale and translate. Nothing on a keystroke,
scroll or page load; nothing in the editor or caret path. Reduced motion turns it all off.

## Do

- Left-align. Use real margins and the reading measure. Let rules (hairlines) divide content.
- Show the product's real output (a typeset page) instead of describing it.
- Write plain, specific copy in sentence case: "Create paper", "Invite a co-author".

## Don't (the bans)

- A centred hero with a gradient, glow, blur, glass or mesh background.
- Three feature cards with an icon in a circle. Emoji. "New" / "Beta" badges as decoration.
- `rounded-2xl` or larger cards; a shadow on everything; all-caps tracked eyebrow labels; fake
  section numbers (01 / 02 / 03).
- Stock or placeholder images; lorem ipsum.
- "Supercharge", "Seamless", "Unlock", "Effortless", "AI-powered".
- Inter or Roboto; new font or animation dependencies; Tailwind's default blue.
- Icon-only buttons without labels in menus.
- Sizes off the scale (`text-[15px]`), weights other than 400/600/650, indigo used as decoration.
