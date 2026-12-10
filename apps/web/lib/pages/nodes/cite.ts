// Pages: citations as the build printed them (P26; DESIGN 2.3). `\cite{shapiro2011}` is drawn as
// "[2]" (or "(Shapiro et al., 2011)": whatever the PDF has where it stands, from printed.ts) and
// opens into its command on Enter (command.ts). This file is what a citation shows; command.ts is
// how it is drawn and opened.
//
// PRINTED-INLINE: a citation the build has not printed where it stands (written since, or in a
// paragraph the line map could not prove) is drawn as the latest build's labels and the forms its
// PDF proved say it prints (printed.ts `citeTyper`). Where they cannot say (a key the build had not
// seen yet, or a command no proven citation shows the form of), it is a placeholder: "…" in the
// text's colour, between the brackets other citations of its command print, and as wide as one of
// them. Its key, muted, which it was drawn as until now, is LaTeX the PDF never shows; the
// placeholder is no truer, but it is not source, and it takes about the room the citation will.
// Where no citation of its command is printed, nothing says how wide it will be, and it is its mark
// alone: as wide as its keys, it made a line wider than TeX's, which ran past its column and was
// cut off (the two-column paper's one citation, which TeX breaks over two lines), or the browser
// wrapped it onto a row the page had not counted and a press on it went to the row below.
import { citeParts } from '../citeform';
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

/** The printed citations by command, and by command and number of keys: a sample of each. */
const samples = new WeakMap<Printed, Map<string, string>>();
function sampleOf(src: string, printed: Printed): string | undefined {
  const parts = citeParts(src);
  if (!parts) return undefined;
  let by = samples.get(printed);
  if (!by) {
    by = new Map();
    for (const [k, text] of printed) {
      const p = citeParts(k);
      if (!p || !text) continue;
      for (const at of [`${p.cmd}|${p.keys.length}`, p.cmd]) if (!by.has(at)) by.set(at, text);
    }
    samples.set(printed, by);
  }
  return by.get(`${parts.cmd}|${parts.keys.length}`) ?? by.get(parts.cmd);
}

/** The placeholder's characters: "…" between the brackets the sample is printed in, if any. */
function placeholder(sample: string | undefined): string {
  const m = sample ? /^([([])[^]*([)\]])$/.exec(sample) : null;
  return m ? `${m[1]}…${m[2]}` : '…';
}

/**
 * What a citation shows. What the build printed where it stands, if it has; else what the latest
 * build's labels say it prints (`typed`, printed.ts `citeTyper`); "[?]" when the bibliography is
 * known and has none of its keys (TeX prints "[?]" for a key it does not know); else a placeholder
 * as wide as a printed citation of its command (`room`), or its mark alone where there is none.
 * For an alias, `target` names its keys and can supply a placeholder sample. Evidence is looked
 * up by the original invocation so the typer can apply its form and definition.
 * `\nocite` prints nothing, and takes no room.
 */
export function citeShown(
  src: string,
  printed: Printed,
  bib: Bibliography,
  typed?: (src: string) => string | undefined,
  target = src,
): Shown {
  const keys = citeKeys(target);
  if (/^\\nocite(?![a-zA-Z])/.test(target))
    return { text: '', how: 'quiet', says: keys.join(', ') };
  const text = printed.get(src) ?? typed?.(src);
  if (text !== undefined) return { text, how: 'build', says: keys.join(', ') };
  if (bib.known && keys.length > 0 && keys.every((k) => !(k in bib.entries)))
    return { text: '[?]', how: 'unknown', says: `${keys.join(', ')}: not in the bibliography` };
  const sample = sampleOf(src, printed) ?? (target === src ? undefined : sampleOf(target, printed));
  const shown: Shown = { text: placeholder(sample), how: 'pending', says: keys.join(', ') };
  return sample === undefined ? shown : { ...shown, room: sample };
}

/** The citation as a kind of atom the page draws. */
export const citeKind = (
  printed: () => Printed,
  bib: () => Bibliography,
  typed?: (src: string) => string | undefined,
): Kind => ({
  type: 'cite',
  noun: 'citation',
  shown: (src) => citeShown(src, printed(), bib(), typed),
  accepts: oneCommand,
  one: 'one citation or reference',
});
