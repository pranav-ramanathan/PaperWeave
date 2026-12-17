import type { ReactNode } from 'react';
import { AppBar } from '../../components/app-bar';
import { SiteFooter } from '../../components/site-footer';
import { cn } from '../../lib/utils';

/**
 * A public reading page (help, the policies): one sheet on the desk, set as a document. The word
 * in the bar leads home. What is on the sheet is styled by `.doc` in app/next/landing.css.
 */
export function PublicSheet({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div data-ui="next">
      <div className="desk flex flex-col">
        <AppBar className="desk-bar" home="/" />
        {/* `page` keeps the "Problem: " that functional.css puts before an alert. */}
        <main className="page flex-1">
          <article className={cn('sheet doc', className)}>{children}</article>
        </main>
        <SiteFooter />
      </div>
    </div>
  );
}
