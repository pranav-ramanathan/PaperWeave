/**
 * Shared footer for public and authentication pages: one quiet line on the desk, under the sheet.
 * Links are plain anchors so the browser does not prefetch routes that are not yet open.
 */
export function SiteFooter() {
  return (
    <footer>
      <div className="site-foot">
        <span>© 2026 PaperWeave</span>
        <nav aria-label="Footer">
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
          <a href="/help">Help</a>
          <a href="mailto:support@paperweave.tech">Contact</a>
        </nav>
      </div>
    </footer>
  );
}
