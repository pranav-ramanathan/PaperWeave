import type { ReactNode } from 'react';
import { cn } from '../lib/utils';
import { ChevronRight } from './icon';
import { Mark } from './mark';

/**
 * One step of "where you are". `label` may be a node (a name that follows a rename); then `id`
 * keys it. `heading` makes the step the page's <h1> (it has no link and is not "current").
 */
export type Crumb = { label: ReactNode; href?: string; id?: string; heading?: boolean };

/**
 * The app bar of the new look: 48 px, sheet colour, a hairline below (the editor's and the
 * sheets' pages put it on the ground instead: `className`). The name of the page is printed
 * matter, so the heading step is set in the paper's type. The mark and the word, then
 * where the person is (`crumbs`), then on the right whatever the page puts in `children` (save
 * status, who else is here, one link out, the theme).
 *
 * Where it goes (PLAN.md section 6, rule 3): inside the page's own <main data-ui='next'>, AFTER
 * the skip link, never in the layout. The bar is several tab stops (the home link, each crumb
 * that is a link, what is in `children`); nothing may come before "Skip to the text", so a page
 * that has that link renders it first and the bar after it. The bar is not a banner landmark (a
 * <header> inside <main> is not), and it has no `position: sticky`: the page scrolls it away.
 *
 * Links are plain anchors, not the framework's: a link in view would be fetched ahead of time,
 * and the tests refuse that (refusals() in tests/e2e/helpers.ts). A crumb that is not a link is
 * where the person is now (`aria-current="page"`).
 *
 * Before a page adds a link here, grep tests/e2e for its name: a second "All papers" link or a
 * second "main.tex" breaks the strict locators.
 */
export function AppBar(props: {
  /**
   * Where the mark and the word lead. `null`: nowhere, as on the page that is home (the papers
   * list), where a link to itself would only be one more stop for the keyboard.
   */
  home?: string | null;
  crumbs?: Crumb[];
  /** The right side: what stays at every width (the page's one primary action, the theme). */
  children?: ReactNode;
  /**
   * The right side's other controls, drawn only from 721 px up, and `more`, the one "More" menu
   * that holds the same actions below that. With `more` the bar is one row at every width: the
   * title gives way with an ellipsis and nothing wraps. From 721 px up (and without `more`) the bar
   * wraps as it always did, so that spaced or enlarged text is never cut off.
   */
  wide?: ReactNode;
  more?: ReactNode;
  className?: string;
}) {
  const { home = '/', crumbs, children, wide, more, className } = props;
  return (
    <header
      className={cn(
        'flex min-h-12 items-center gap-x-3 gap-y-1 border-b bg-card px-4 py-1.5',
        'flex-wrap',
        more && 'app-bar max-[720px]:flex-nowrap max-[720px]:gap-x-2 max-[720px]:px-2',
        className,
      )}
    >
      {home === null ? (
        <span className="flex items-center gap-2 font-roman text-[1.25rem] leading-none">
          <Mark />
          PaperWeave
        </span>
      ) : (
        <a
          href={home}
          className={cn(
            'flex items-center gap-2 rounded-sm font-roman text-[1.25rem] leading-none',
            more && 'max-[720px]:shrink-0',
          )}
        >
          <Mark />
          <span className={more ? 'max-[720px]:sr-only' : undefined}>PaperWeave</span>
        </a>
      )}
      {crumbs && crumbs.length > 0 && (
        <nav aria-label="Where you are" className="min-w-0">
          <ol
            className={cn(
              'flex min-w-0 flex-wrap items-center gap-1',
              more && 'max-[720px]:flex-nowrap',
            )}
          >
            {crumbs.map((c) => (
              <li
                key={c.id ?? String(c.label)}
                className="flex min-w-0 items-center gap-1 text-muted-foreground"
              >
                <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                {c.heading ? (
                  <h1 className="truncate font-roman text-[1.1875rem] leading-normal font-normal text-foreground">
                    {c.label}
                  </h1>
                ) : c.href ? (
                  <a href={c.href} className="rounded-sm underline-offset-4 hover:underline">
                    {c.label}
                  </a>
                ) : (
                  <span aria-current="page" className="truncate font-medium text-foreground">
                    {c.label}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </nav>
      )}
      {(children || wide || more) && (
        <div
          className={cn(
            'ml-auto flex flex-wrap items-center gap-2',
            more && 'max-[720px]:shrink-0 max-[720px]:flex-nowrap max-[720px]:gap-1',
          )}
        >
          {wide && <div className="flex items-center gap-2 max-[720px]:hidden">{wide}</div>}
          {more && <div className="flex min-[721px]:hidden">{more}</div>}
          {children}
        </div>
      )}
    </header>
  );
}
