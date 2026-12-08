// Pages: references as the build printed them (P26; DESIGN 2.3). `\ref{sec:method}` is drawn as
// "2", `\eqref{eq:latency}` as "(1)", `\autoref{fig:flow}` as "Figure 1": what the PDF has where
// the command stands (printed.ts), and for `\ref`, `\eqref` and `\pageref` where it has not (a
// paragraph written since the build, a figure's caption), the number the build's .aux gave the
// label (`numbers()`, from `\newlabel`). Until a build knows the label it shows the key, muted;
// once one does and the label is not there, TeX prints "??" and so does the page. Opens into its
// command on Enter (command.ts).
//
// `\cref`, `\Cref` and `\autoref` print a name before the number ("Algorithm 1"), and the .aux
// names only the counter (cleveref's `[algorithm]`, hyperref's `algorithm.1`). Where the PDF
// proved what the same command printed for a label of the same counter, that name is used. Else,
// for cleveref, its own English names (cleveref.sty), in whichever of its four spellings
// (`capitalise`, `noabbrev`) every name the PDF proved for that command agrees with; at least one
// must. Otherwise, as before, the key: a name not known is not guessed. One label only: several
// are joined by words a package chooses ("Sections 2 and 3").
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

/** cleveref's English names, as `\Cref` prints them (cleveref.sty), by counter. */
const CREF_NAMES: Record<string, string> = {
  ...{ equation: 'Equation', figure: 'Figure', subfigure: 'Figure', table: 'Table' },
  ...{ subtable: 'Table', page: 'Page', part: 'Part', chapter: 'Chapter', section: 'Section' },
  ...{ subsection: 'Section', subsubsection: 'Section', appendix: 'Appendix' },
  ...{ subappendix: 'Appendix', subsubappendix: 'Appendix', subsubsubappendix: 'Appendix' },
  ...{ enumi: 'Item', enumii: 'Item', enumiii: 'Item', enumiv: 'Item', enumv: 'Item' },
  ...{ footnote: 'Footnote', theorem: 'Theorem', lemma: 'Lemma', corollary: 'Corollary' },
  ...{ proposition: 'Proposition', definition: 'Definition', result: 'Result' },
  ...{ example: 'Example', remark: 'Remark', note: 'Note', algorithm: 'Algorithm' },
  ...{ listing: 'Listing', line: 'Line' },
};
/** The names cleveref abbreviates unless `noabbrev`. */
const CREF_ABBREV: Record<string, string> = { equation: 'Eq.', figure: 'Fig.', subfigure: 'Fig.' };
/** cleveref's four spellings of a name: with `capitalise` and `noabbrev`, each on or off. */
const SPELLINGS: ((type: string) => string | undefined)[] = [
  (t) => CREF_NAMES[t],
  (t) => CREF_ABBREV[t] ?? CREF_NAMES[t],
  (t) => CREF_NAMES[t]?.toLowerCase(),
  (t) => (CREF_ABBREV[t] ?? CREF_NAMES[t])?.toLowerCase(),
];

/** What comes before and after the number: "Algorithm " and "", "Equation (" and ")". */
type Form = { pre: string; post: string };
const formOf = (text: string, number: string): Form | null => {
  const at = number ? text.lastIndexOf(number) : -1;
  const post = at < 0 ? '' : text.slice(at + number.length);
  return at > 0 && (post === '' || post === ')') ? { pre: text.slice(0, at), post } : null;
};
/** cleveref's own form of a name: an equation's number is in parentheses. */
const crefForm = (name: string, type: string): Form =>
  type === 'equation' ? { pre: `${name} (`, post: ')' } : { pre: `${name} `, post: '' };

/**
 * What a `\cref`, `\Cref` or `\autoref` of one label prints, from what the PDF proved the same
 * command printed for others (`printed`) and the counters of the .aux; undefined where that is
 * not known.
 */
function namedRef(name: string, key: string, printed: Printed, built: Numbers) {
  const counter = (k: string) =>
    name === 'autoref' ? built.labels[k]?.autoref : built.labels[k]?.cref;
  const type = counter(key);
  const number = built.labels[key]?.number;
  if (!type || !number) return undefined;
  const proven = new Map<string, Form>();
  for (const [src, text] of printed) {
    const m = REF.exec(src);
    const k = m?.[1] === name && !m[3] ? refKeys(src) : [];
    const t = k.length === 1 ? counter(k[0]) : undefined;
    const form = t && formOf(text, built.labels[k[0]]?.number ?? '');
    if (t && form) proven.set(t, form);
  }
  let form = proven.get(type);
  if (!form && name !== 'autoref' && CREF_NAMES[type]) {
    const same = (a: Form, b: Form) => a.pre === b.pre && a.post === b.post;
    const fits = SPELLINGS.filter((spell) =>
      [...proven].every(([t, f]) => !CREF_NAMES[t] || same(crefForm(spell(t)!, t), f)),
    );
    const named = [...proven.keys()].some((t) => CREF_NAMES[t]);
    const forms = fits.map((spell) => crefForm(spell(type)!, type));
    if (named && forms.length && forms.every((f) => same(f, forms[0]))) form = forms[0];
  }
  return form && `${form.pre}${number}${form.post}`;
}

/**
 * What a reference shows: what the build printed where it stands; else, for the three commands
 * whose print is the .aux's own words, that; for `\cref`, `\Cref` and `\autoref`, the name the
 * build is known to print for its counter and the .aux's number (`namedRef`); else the keys.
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
  if (
    built.known &&
    keys.length === 1 &&
    (name === 'cref' || name === 'Cref' || name === 'autoref')
  ) {
    if (!built.labels[keys[0]]) return { text: '??', how: 'unknown', says };
    const named = namedRef(name, keys[0], printed, built);
    if (named) return { text: named, how: 'build', says };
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
