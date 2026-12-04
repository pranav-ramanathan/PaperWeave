// Pages: which line breaker is on (decision D1). Both policies are built until gate G1, where the
// owner writes with each and keeps one; until then this is the switch between them.
//
// - `tex`: TeX's total fit with its hyphenation, so that the lines typed are mostly the lines the
//   build will make (DESIGN 4.5). What D1 chose.
// - `first-fit`: as a browser breaks; the baseline, and the fallback. The default for now:
//   `tex` is not yet what the build does on every line. `tests/e2e/pages.spec.ts` (P17) holds
//   every justified line to the column's right edge, a hyphen drawn by the style sheet counted,
//   and lets a line stick out only where TeX's own log reports the same paragraph overfull. With
//   `?breaker=tex` the paper of that test has a line overfull (a paragraph's second line, 21.7 px
//   too wide, spaces at their shrink limit) that TeX's build does not report. D1's default
//   waits for the breaker to match TeX there.
//
// The choice is the person's, in this browser: kept in local storage, read once, and changed
// without a reload, by `setBreakPolicy` (the view's shortcut, Mod+Alt+Shift+B, calls it), by
// `?breaker=tex` or `?breaker=first-fit` in the address, or by another tab. Every view that
// listens (`onBreakPolicy`) breaks its paragraphs again at once. Nothing of it is in the paper.
import type { BreakPolicy } from './lines';

export type { BreakPolicy };

export const POLICIES: readonly BreakPolicy[] = ['tex', 'first-fit'];

/** The default until G1 decides for good (see above). */
export const DEFAULT_POLICY: BreakPolicy = 'first-fit';

const KEY = 'pw:pages:breaker';

/** What the person calls each policy, in the status line. */
export const POLICY_NAMES: Record<BreakPolicy, string> = {
  tex: 'TeX (total fit, hyphenation)',
  'first-fit': 'first fit (as a browser breaks)',
};

const isPolicy = (v: unknown): v is BreakPolicy => POLICIES.includes(v as BreakPolicy);

// Storage can be missing or refuse (a private window, blocked site data): the switch then lasts
// as long as the page does.
function stored(): BreakPolicy | null {
  try {
    const v = localStorage.getItem(KEY);
    return isPolicy(v) ? v : null;
  } catch {
    return null;
  }
}
function store(p: BreakPolicy) {
  try {
    localStorage.setItem(KEY, p);
  } catch {
    // Kept for this page only.
  }
}

let current: BreakPolicy | null = null;
const listeners = new Set<(p: BreakPolicy) => void>();

/** The policy on now: the address's, else the one stored, else the default. */
export function breakPolicy(): BreakPolicy {
  if (current) return current;
  if (typeof window === 'undefined') return DEFAULT_POLICY;
  const asked = new URLSearchParams(window.location.search).get('breaker');
  if (isPolicy(asked)) {
    store(asked);
    current = asked;
  } else current = stored() ?? DEFAULT_POLICY;
  return current;
}

/** Turn a policy on, here and in every view listening; remembered in this browser. */
export function setBreakPolicy(p: BreakPolicy) {
  if (!isPolicy(p)) return;
  store(p);
  changed(p);
}

/** The other policy. */
export const otherPolicy = (p: BreakPolicy): BreakPolicy => (p === 'tex' ? 'first-fit' : 'tex');

function changed(p: BreakPolicy) {
  if (p === breakPolicy()) return;
  current = p;
  for (const fn of [...listeners]) fn(p);
}

// Another tab of this browser switched.
function fromStorage(event: StorageEvent) {
  if (event.key === KEY && isPolicy(event.newValue)) changed(event.newValue);
}

/** Be told when the policy changes. Returns the function that stops it. */
export function onBreakPolicy(fn: (p: BreakPolicy) => void): () => void {
  if (!listeners.size && typeof window !== 'undefined')
    window.addEventListener('storage', fromStorage);
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (!listeners.size && typeof window !== 'undefined')
      window.removeEventListener('storage', fromStorage);
  };
}
