'use client';
import { buttonVariants } from '../components/ui/button';

// Shown when a page could not be made: something the service depends on did not answer, or
// there is a fault in the service. (The framework's own page for this brings a style sheet
// that the pages' content policy refuses.) What went wrong is in the server's log, not here.
export default function Failed() {
  return (
    <main data-ui="next" className="page">
      {/* React puts a title in the head. A client component has no `metadata`. */}
      <title>This page could not be shown — PaperWeave</title>
      {/* A slip on the desk (`.slip` in app/next/landing.css). */}
      <div className="desk slip-desk">
        <div className="sheet sheet-narrow slip">
          <h1>This page could not be shown</h1>
          <p>
            Something went wrong on the service&apos;s side, not yours. What was already saved is
            still saved. If you were making a change, it may or may not have been made: look before
            making it again.
          </p>
          <p className="slip-actions">
            {/* The page is asked for again from the server. The framework's own way of trying again
                draws the same failure again without asking. */}
            <button
              type="button"
              className={buttonVariants({ variant: 'default' })}
              onClick={() => location.reload()}
            >
              Try again
            </button>{' '}
            <a href="/projects">All papers</a>
          </p>
        </div>
      </div>
    </main>
  );
}
