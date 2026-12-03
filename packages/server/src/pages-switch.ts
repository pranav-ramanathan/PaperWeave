// The Pages switch, read the same way by the web app and the workers (docs/settings.md, `PAGES`).

/**
 * Whether Pages is turned on: `PAGES` is `1` (on) or unset, empty or `0` (off, the default).
 * Anything else is a mistake in the deployment and stops the one that asks, as `VERSIONS` does,
 * rather than being read as one or the other.
 */
export function pagesEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const value = env.PAGES?.trim();
  if (value === undefined || value === '' || value === '0') return false;
  if (value === '1') return true;
  throw new Error(`PAGES must be 1 or 0, not "${value}"`);
}
