import type { ReactNode } from 'react';
import { AppBar } from './app-bar';
import { KitProvider } from './kit';

/**
 * The frame of a one-question page: sign-in, the page the emailed link leads to, an invitation,
 * "nothing here", a form that asks before it acts. A slip: a small sheet on the desk
 * (next/sheet.css), under the bar, with the page's content set on it by next/slips.css. The page's
 * own <main data-ui='next'>.
 *
 * The bar's word and mark are not a link and not read out (the heading says where this is): a
 * link here would be a tab stop before the page's own, and the tests press Tab from the top of
 * the page. `className` is for the sheet's content.
 */
export function SmallPage({
  children,
  className,
  wide = false,
}: {
  children: ReactNode;
  className?: string;
  /** A full sheet, for a page that shows lines of text or a table (56rem, not 30rem). */
  wide?: boolean;
}) {
  return (
    // `page` keeps the "Problem: " that functional.css puts before an alert.
    // The utilities need an element inside the scope element: they do not match the <main> itself.
    <main data-ui="next" className="page">
      <KitProvider>
        <div className="desk">
          <div aria-hidden="true">
            <AppBar home={null} className="desk-bar" />
          </div>
          {/* One column no wider than the sheet, and text that breaks inside a word that does
              not fit (a paper's name, an email address): an `auto` column takes the width of
              the longest word, and a heading's `break-word` does not narrow that. */}
          <div
            className={
              (wide ? 'sheet' : 'sheet sheet-narrow') +
              ' slipsheet' +
              (className ? ` ${className}` : '')
            }
          >
            {children}
          </div>
        </div>
      </KitProvider>
    </main>
  );
}
