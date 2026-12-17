/**
 * Shared footer for public and authentication pages. Links are plain anchors so the browser does
 * not prefetch routes that are not yet open.
 */
export function SiteFooter() {
  return (
    <footer data-ui="next">
      <div className="border-t border-border bg-background text-muted-foreground">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-6 text-sm sm:px-6">
          <span>© 2026 PaperWeave</span>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <a
              href="/privacy"
              className="rounded-sm underline-offset-4 transition-colors duration-(--pw-fast) hover:text-foreground hover:underline"
            >
              Privacy
            </a>
            <a
              href="/terms"
              className="rounded-sm underline-offset-4 transition-colors duration-(--pw-fast) hover:text-foreground hover:underline"
            >
              Terms
            </a>
            <a
              href="/help"
              className="rounded-sm underline-offset-4 transition-colors duration-(--pw-fast) hover:text-foreground hover:underline"
            >
              Help
            </a>
            <a
              href="mailto:support@paperweave.tech"
              className="rounded-sm underline-offset-4 transition-colors duration-(--pw-fast) hover:text-foreground hover:underline"
            >
              Contact
            </a>
          </nav>
        </div>
      </div>
    </footer>
  );
}
