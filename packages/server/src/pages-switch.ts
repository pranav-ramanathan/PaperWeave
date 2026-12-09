// The Pages switch, read the same way by the web app and the workers (docs/settings.md, `PAGES`).

/**
 * Whether Pages is turned on: `PAGES` is unset, empty or `1` (on, the default) or `0` (off: the
 * old visual view, kept only for its tests). Anything else is a mistake in the deployment and
 * stops the one that asks, as `VERSIONS` does, rather than being read as one or the other.
 */
export function pagesEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const value = env.PAGES?.trim();
  if (value === undefined || value === '' || value === '1') return true;
  if (value === '0') return false;
  throw new Error(`PAGES must be 1 or 0, not "${value}"`);
}
