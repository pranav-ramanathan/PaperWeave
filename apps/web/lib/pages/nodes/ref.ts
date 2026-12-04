// Pages: references as the build printed them (P26; DESIGN 2.3). `\ref{sec:method}` is drawn as
// "2", `\eqref{eq:latency}` as "(1)", `\autoref{fig:flow}` as "Figure 1": what the PDF has where
// the command stands (printed.ts), and for `\ref`, `\eqref` and `\pageref` where it has not (a
// paragraph written since the build, a figure's caption), the number the build's .aux gave the
// label (`numbers()`, from `\newlabel`). Until a build knows the label it shows the key, muted;
// once one does and the label is not there, TeX prints "??" and so does the page. Opens into its
// command on Enter (command.ts).
import type { Numbers } from '../../numbers';
import type { Printed } from '../printed';
import { type Kind, oneCommand, type Shown } from './command';

const REF = /^\\(\w+)\*?(?:\[[^\]]*\])*\{([^}]*)\}(?:\{([^}]*)\})?/;

/** The keys a reference names (`\crefrange` names two labels; the others one, or a list). */
export function refKeys(src: string): string[] {
  const m = REF.exec(src);
  if (!m) return [];
  const range = m[1].endsWith('range') && m[3] !== undefined;
  return [m[2], ...(range ? [m[3]] : [])].flatMap((g) => g.split(',')).map((k) => k.trim());
}

/**
 * What a reference shows: what the build printed where it stands; else, for the three commands
 * whose print is the .aux's own words, that; else the keys.
 */
export function refShown(src: string, printed: Printed, built: Numbers): Shown {
  const keys = refKeys(src);
  const says = keys.join(', ');
  const text = printed.get(src);
  if (text !== undefined) return { text, how: 'build', says };
  const name = REF.exec(src)?.[1];
  if (
    built.known &&
    keys.length > 0 &&
    (name === 'ref' || name === 'eqref' || name === 'pageref')
  ) {
    const each = keys.map(
      (k) => (name === 'pageref' ? built.labels[k]?.page : built.labels[k]?.number) || '??',
    );
    const all = each.join(', ');
    return {
      text: name === 'eqref' ? `(${all})` : all,
      how: each.includes('??') ? 'unknown' : 'build',
      says,
    };
  }
  return { text: says || src, how: 'key', says };
}

/** The reference as a kind of atom the page draws. */
export const refKind = (printed: () => Printed, built: () => Numbers): Kind => ({
  type: 'ref',
  noun: 'reference',
  shown: (src) => refShown(src, printed(), built()),
  accepts: oneCommand,
  one: 'one citation or reference',
});
