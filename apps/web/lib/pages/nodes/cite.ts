// Pages: citations as the build printed them (P26; DESIGN 2.3). `\cite{shapiro2011}` is drawn as
// "[2]" (or "(Shapiro et al., 2011)": whatever the PDF has where it stands, from printed.ts) and
// opens into its command on Enter (command.ts). Before a build has printed it, or for text the
// build did not see, it is drawn as its key, muted, which is a width the breaker measures like any
// other. This file is what a citation shows; command.ts is how it is drawn and opened.
import { type Bibliography } from '../../bibliography';
import type { Printed } from '../printed';
import { type Kind, oneCommand, type Shown } from './command';

/** The keys a citation names: the last brace group of the command, split at its commas. */
export function citeKeys(src: string): string[] {
  const open = src.lastIndexOf('{');
  if (open < 0 || !src.endsWith('}')) return [];
  return src
    .slice(open + 1, -1)
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
}

/**
 * What a citation shows. What the build printed where it stands, if it has; else its keys; and
 * "[?]" when the bibliography is known and has none of them (TeX prints "[?]" for a key it does
 * not know). `\nocite` prints nothing, and takes no room.
 */
export function citeShown(src: string, printed: Printed, bib: Bibliography): Shown {
  if (/^\\nocite(?![a-zA-Z])/.test(src))
    return { text: '', how: 'quiet', says: citeKeys(src).join(', ') };
  const keys = citeKeys(src);
  const text = printed.get(src);
  if (text !== undefined) return { text, how: 'build', says: keys.join(', ') };
  if (bib.known && keys.length > 0 && keys.every((k) => !(k in bib.entries)))
    return { text: '[?]', how: 'unknown', says: `${keys.join(', ')}: not in the bibliography` };
  return { text: keys.join(', ') || src, how: 'key', says: keys.join(', ') };
}

/** The citation as a kind of atom the page draws. */
export const citeKind = (printed: () => Printed, bib: () => Bibliography): Kind => ({
  type: 'cite',
  noun: 'citation',
  shown: (src) => citeShown(src, printed(), bib()),
  accepts: oneCommand,
  one: 'one citation or reference',
});
