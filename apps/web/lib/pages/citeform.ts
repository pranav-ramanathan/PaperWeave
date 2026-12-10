// Pages: what a citation prints, from the build's .aux and from what the PDF proved of other
// citations (CITE-AUX). printed.ts reads a citation the line map proves straight from the PDF.
// This is for the others: a citation in a paragraph the map cannot prove.
//
// The .aux gives each key its parts (`\bibcite`): a label ("2", "Lam78") under LaTeX's own
// bibliography, or natbib's number, year, short and long author lists (apps/workers, labels.ts).
// What a command prints around and between those parts depends on the class, the package and its
// options: "[1, 2, p. 3]" under LaTeX's \cite, "[1], [2]" in IEEEtran, "(Knuth, 1984; Lamport,
// 1978)" or "Knuth [1984]" under natbib. None of that is guessed here. It is read from the
// citations of the same command that the PDF did prove: each is spelt as literal marks and the
// parts of its keys and notes, and that spelling is the command's form:
//
//   open, [pre note, before-keys], unit of key 1, between, unit of key 2, ..., [after-keys, post note], close
//
// A unit is the key's parts in the order the PDF printed them, with the marks between them
// (natbib's \citet: short, " [", year). Each piece of the form is known only from a proven
// citation that has it (`between` from one with several keys, `after-keys` from one with a note),
// and every proven citation of the command must agree with every piece: one that does not, and
// that piece is not known. A citation is drawn from the form only when every piece it needs is
// known. Marks never hold a letter or a digit, so an author's name or a number printed by a
// macro the .aux does not hold is never taken for one.
//
// Packages that sort or compress several keys ("[1–4]" for 3, 2, 4, 1) are not modelled: several
// keys are drawn only in increasing order with no run of three, unless a proven citation of the
// command shows otherwise; natbib's merging of one author's years ("Knuth, 1984, 1986") is never
// drawn. Nor is a key whose author lists differ under natbib's `longnamesfirst`, where its first
// citation prints the long one (`drawableCites`), or a command that capitalises (`\Citet`).
// biblatex writes no labels to the .aux (only `\abx@aux@cite`), so its citations are left
// to the line map.
//
// Pure: no DOM, no network.
// Not in the package's index; the spelling the line map compares the PDF and the source in.
import { canon } from '../../../../packages/latex/src/linemap.ts';
// Not in the package's index either; what TeX's ligatures print.
import { ligatured } from '../../../../packages/latex/src/ligature.ts';

/** What the .aux says of a key: LaTeX's label, or natbib's parts (labels.ts `NatCite`). */
export type AuxCite = string | { number: string; year?: string; short?: string; long?: string };

/** A citation command as written: its name (with any star), its notes and its keys. */
export type CiteParts = { cmd: string; pre?: string; post?: string; keys: string[] };

const NOTE = String.raw`\[([^\[\]]*)\]\s*`;
const CITE = new RegExp(String.raw`^\\([a-zA-Z]+\*?)\s*(?:${NOTE})?(?:${NOTE})?\{([^{}\\%]*)\}$`);

/**
 * The parts of `\cmd[pre][post]{a,b}`: one note is the post note, two are pre and post. An empty
 * post note after a pre note is none (natbib's `\citep[see][]{a}`). Null for anything else.
 */
export function citeParts(src: string): CiteParts | null {
  const m = CITE.exec(src);
  if (!m) return null;
  const [, cmd, one, two, list] = m;
  const keys = list.split(',').map((k) => k.trim());
  if (keys.some((k) => !k || /\s/.test(k))) return null;
  if (two === undefined) return { cmd, keys, ...(one === undefined ? {} : { post: one }) };
  return { cmd, keys, pre: one, ...(two.trim() ? { post: two } : {}) };
}

/**
 * The text a note prints: ties are spaces, dashes and quotes TeX's ligatures (ligature.ts).
 * Undefined for an empty note, and for any macro, group or special character: what those print is
 * not known here (a bare `"` prints by the font encoding).
 */
export function noteText(tex: string): string | undefined {
  if (/[\\{}$%&#^_"]/.test(tex)) return undefined;
  const s = ligatured(tex, false).replace(/~/g, ' ').replace(/\s+/g, ' ').trim();
  return s || undefined;
}

/** The parts of a key the PDF may print, by name. */
type Fields = Record<string, string>;
/**
 * The order a tie between two parts that spell the same text is settled in. natbib's starred
 * commands (`\citet*`, `\citep*`, `\citeauthor*`) print the long author list, the others the
 * short one; for a one-author entry the two are the same text.
 */
const priority = (cmd: string) =>
  cmd.endsWith('*')
    ? ['label', 'long', 'short', 'year', 'number']
    : ['label', 'short', 'long', 'year', 'number'];
function fieldsOf(c: AuxCite | undefined): Fields | null {
  if (typeof c === 'string') return c ? { label: c } : null;
  if (!c || typeof c !== 'object' || typeof c.number !== 'string' || !c.number) return null;
  const out: Fields = { number: c.number };
  for (const f of ['year', 'short', 'long'] as const) {
    const v = c[f];
    if (typeof v === 'string' && v) out[f] = v;
  }
  // natbib prints the short list where an entry has no long one (its \bibcite's fourth group is
  // empty for one author), so a starred command prints the short list there.
  if (out.long === undefined && out.short !== undefined) out.long = out.short;
  return out;
}

/** How many characters of `text` from `at` spell `value`, as the line map compares them; else 0. */
function spells(text: string, at: number, value: string): number {
  const want = canon(value);
  if (!want || /\s/.test(text[at] ?? ' ')) return 0;
  let got = '';
  for (let q = at; q < text.length; q++) {
    got += canon(text[q]);
    if (got.length > want.length || !want.startsWith(got)) return 0;
    if (got === want && !/\s/.test(text[q])) return q + 1 - at;
  }
  return 0;
}

type Token = { lit: string } | { key: number; field: string } | { note: 'pre' | 'post' };

/**
 * A printed citation spelt as marks and the parts of its keys and notes, keys in their order.
 * Null where a letter or digit is not one of those parts, or a key or note is not printed.
 */
function spell(
  text: string,
  keys: readonly Fields[],
  notes: { pre?: string; post?: string },
  order: readonly string[],
): Token[] | null {
  const out: Token[] = [];
  let lit = '';
  let cur = -1;
  const used = { pre: false, post: false };
  for (let at = 0; at < text.length;) {
    let best: { len: number; token: Token } | null = null;
    const offer = (len: number, token: Token) => {
      if (len > (best?.len ?? 0)) best = { len, token };
    };
    if (notes.pre !== undefined && !used.pre && cur < 0)
      offer(spells(text, at, notes.pre), { note: 'pre' });
    if (notes.post !== undefined && !used.post && cur === keys.length - 1)
      offer(spells(text, at, notes.post), { note: 'post' });
    for (const k of [cur, cur + 1])
      if (k >= 0 && k < keys.length && !(k === cur && used.post))
        for (const f of order)
          if (keys[k][f] !== undefined) offer(spells(text, at, keys[k][f]), { key: k, field: f });
    const found = best as { len: number; token: Token } | null;
    if (found) {
      if (lit) out.push({ lit });
      lit = '';
      out.push(found.token);
      if ('note' in found.token) used[found.token.note] = true;
      if ('key' in found.token) cur = found.token.key;
      at += found.len;
      continue;
    }
    if (/[\p{L}\p{N}]/u.test(text[at])) return null;
    lit += text[at++];
  }
  if (lit) out.push({ lit });
  if (cur !== keys.length - 1) return null;
  if ((notes.pre !== undefined && !used.pre) || (notes.post !== undefined && !used.post))
    return null;
  return out;
}

/** A command's form, as one proven citation shows it; the pieces it has no word on are absent. */
type Shape = {
  open: string;
  fields: string[];
  inner: string[];
  close: string;
  between?: string;
  beforeKeys?: string;
  afterKeys?: string;
};

/** The form a spelt citation shows, or null where its tokens are not in that order. */
function shapeOf(tokens: Token[], keys: number, notes: { pre: boolean; post: boolean }) {
  let i = 0;
  const lit = () => {
    const t = tokens[i];
    if (t && 'lit' in t) {
      i++;
      return t.lit;
    }
    return '';
  };
  const shape: Shape = { open: lit(), fields: [], inner: [], close: '' };
  if (notes.pre) {
    const t = tokens[i];
    if (!t || !('note' in t) || t.note !== 'pre') return null;
    i++;
    shape.beforeKeys = lit();
  }
  for (let k = 0; k < keys; k++) {
    const fields: string[] = [];
    const inner: string[] = [];
    let after = '';
    for (;;) {
      const t = tokens[i];
      if (!t || !('key' in t) || t.key !== k) break;
      if (fields.length) inner.push(after);
      fields.push(t.field);
      i++;
      after = lit();
    }
    if (!fields.length) return null;
    if (k === 0) [shape.fields, shape.inner] = [fields, inner];
    else if (fields.join() !== shape.fields.join() || inner.join('\0') !== shape.inner.join('\0'))
      return null;
    if (k < keys - 1) {
      if (shape.between !== undefined && shape.between !== after) return null;
      shape.between = after;
    } else if (notes.post) {
      const t = tokens[i];
      if (!t || !('note' in t) || t.note !== 'post') return null;
      i++;
      shape.afterKeys = after;
      shape.close = lit();
    } else shape.close = after;
  }
  return i === tokens.length ? shape : null;
}

/** What is known of one command's form: each piece, or `false` where proven citations disagree. */
export type Form = {
  base?: { open: string; fields: string[]; inner: string[]; close: string } | false;
  between?: string | false;
  beforeKeys?: string | false;
  afterKeys?: string | false;
  /** True if a proven citation kept its keys out of rank order. False requires known ranks. */
  keepsOrder?: boolean;
  /** Whether a run of three or more keys can be drawn without compressing it. */
  keepsRuns?: boolean;
};

const PIECES = ['between', 'beforeKeys', 'afterKeys'] as const;

/** The order a sorting package would put a key in: its number, where it has one. */
const rankOf = (f: Fields) => {
  const n = f.number ?? f.label;
  return n !== undefined && /^\d+$/.test(n) ? Number(n) : undefined;
};
const increasing = (r: number[]) => r.every((n, i) => i === 0 || n > r[i - 1]);
const runOfThree = (r: number[]) =>
  r.some((n, i) => i >= 2 && r[i - 1] === n - 1 && r[i - 2] === n - 2);

/**
 * Each command's form, from the citations the PDF proved (`proven`: by their LaTeX, what they
 * printed) and the parts of their keys (`cites`).
 */
export function citeForms(
  proven: Iterable<readonly [string, string]>,
  cites: Readonly<Record<string, AuxCite>>,
): Map<string, Form> {
  const forms = new Map<string, Form>();
  for (const [src, text] of proven) {
    const parts = citeParts(src);
    if (!parts) continue;
    const keys = parts.keys.map((k) => (Object.hasOwn(cites, k) ? fieldsOf(cites[k]) : null));
    if (keys.some((k) => !k)) continue;
    const pre = parts.pre === undefined ? undefined : noteText(parts.pre);
    const post = parts.post === undefined ? undefined : noteText(parts.post);
    // A note this page cannot spell says nothing of the form.
    if ((parts.pre !== undefined && !pre) || (parts.post !== undefined && !post)) continue;
    const form = forms.get(parts.cmd) ?? {};
    forms.set(parts.cmd, form);
    const tokens = spell(text, keys as Fields[], { pre, post }, priority(parts.cmd));
    const shape =
      tokens && shapeOf(tokens, keys.length, { pre: pre !== undefined, post: post !== undefined });
    if (!shape) {
      // Not printed as any form would print it. With one key: every piece it has is in doubt.
      // With several, it was sorted, compressed or merged (which `citeByForm` never draws), so it
      // says nothing of the pieces.
      if (keys.length === 1) {
        if (!pre && !post) form.base = false;
        if (pre) form.beforeKeys = false;
        if (post) form.afterKeys = false;
      }
      continue;
    }
    const base = { open: shape.open, fields: shape.fields, inner: shape.inner, close: shape.close };
    if (form.base === undefined) form.base = base;
    else if (form.base && JSON.stringify(form.base) !== JSON.stringify(base)) form.base = false;
    for (const piece of PIECES) {
      const got = shape[piece];
      if (got === undefined) continue;
      if (form[piece] === undefined) form[piece] = got;
      else if (form[piece] !== got) form[piece] = false;
    }
    const ranks = (keys as Fields[]).map(rankOf);
    if (keys.length > 1 && ranks.every((r) => r !== undefined)) {
      if (!increasing(ranks as number[])) form.keepsOrder = true;
      if (runOfThree(ranks as number[])) form.keepsRuns = true;
    }
  }
  return forms;
}

// ---------------------------------------------------------------- natbib's own commands
//
// PRINTED-INLINE. natbib's author-year commands print the same parts of a key in ways its manual
// fixes, given four marks: the brackets, the mark between two citations, and the one between an
// author and a year (`\setcitestyle{round,citesep={;},aysep={,}}`, or `\bibpunct`). So one proven
// citation says how the others print: `\citep{k}` "(Knuth, 1984)" says that `\citet{k}` prints
// "Knuth (1984)", `\citeyearpar{k}` "(1984)" and `\citep{a,b}` "(Knuth, 1984; Lamport, 1978)".
// A command the PDF proved keeps its own form; this fills in only the others. It does so only
// where a proven `\citep` or `\citet` (or a macro that stands for one) printed its key's author
// list and year in brackets as natbib does, and none printed a number. `\citeyearpar` supplies
// marks, but its year alone looks the same in numeric mode.
// A textual singleton shows the brackets, but neither separator. Missing separators can come
// from stock natbib's settings, including package options that disable bibliography-style
// punctuation. Where the paper sets its own marks (`\bibpunct`, `\setcitestyle`, `\citestyle`),
// use the PDF's marks alone. This includes the post-note separator shared by `\citep` and `\citet`.

/** The four marks of natbib's author-year citations, each with the space natbib puts after it. */
type Marks = { open: string; close: string; citesep: string; aysep: string };
type Mark = keyof Marks;

const NUMERIC_STYLES = new Set(['plain', 'alpha', 'abbrv', 'unsrt', 'cospar', 'esa', 'nature']);
const COMMA_STYLES = new Set(['plainnat', 'abbrvnat', 'unsrtnat', 'agsm', 'kluwer']);
const SEMICOLON_STYLES = new Set([
  'chicago',
  'named',
  'agu',
  'copernicus',
  'egu',
  'egs',
  'dcu',
  'aa',
  'pass',
  'anngeo',
  'nlinproc',
]);
const SPACE_STYLES = new Set(['agsm', 'kluwer', 'aa']);
const DISABLE_BIBSTYLE = [
  'round',
  'square',
  'angle',
  'curly',
  'comma',
  'semicolon',
  'colon',
  'nobibstyle',
];

/** Stock natbib's separators; the proof already tells us which brackets it used. */
function natbibSeparators(paper: string): Pick<Marks, 'aysep' | 'citesep'> | undefined {
  const preamble = paper.split(/\\begin\s*\{\s*document\s*\}/, 1)[0]!;
  const options = new Set<string>();
  const add = (list: string) => list.split(',').forEach((option) => options.add(option.trim()));
  const hasNatbib = (packages: string) => packages.split(',').some((p) => p.trim() === 'natbib');
  let loadAt: number | undefined;
  for (const match of preamble.matchAll(
    /\\(documentclass|usepackage|RequirePackage)\s*(?:\[([^\]]*)\]\s*)?\{([^{}]*)\}/g,
  )) {
    const [, command, list, packages] = match;
    if (command === 'documentclass') add(list ?? '');
    else if (hasNatbib(packages!)) {
      loadAt ??= match.index;
      add(list ?? '');
    }
  }
  for (const match of preamble.matchAll(/\\PassOptionsToPackage\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g)) {
    const [, list, packages] = match;
    if (!hasNatbib(packages!)) continue;
    // An indirect package load could have happened on either side of these options.
    if (loadAt === undefined) return undefined;
    if (match.index < loadAt) add(list!);
  }
  if (options.has('numbers') || options.has('super')) return undefined;

  // natbib processes options in declaration order. `colon` is an alias for `semicolon`, and
  // an explicit `bibstyle` comes last and re-enables the usual bibliography-style override.
  const useStyle =
    options.has('bibstyle') || !DISABLE_BIBSTYLE.some((option) => options.has(option));
  const style = useStyle
    ? (/\\bibliographystyle\s*\{\s*([^}\s]+)\s*\}/.exec(paper)?.[1] ?? '')
    : '';
  if (NUMERIC_STYLES.has(style)) return undefined;
  const commaOption = options.has('comma') && !options.has('semicolon') && !options.has('colon');
  const citesep =
    COMMA_STYLES.has(style) || (!SEMICOLON_STYLES.has(style) && commaOption) ? ', ' : '; ';
  const aysep = SPACE_STYLES.has(style) ? ' ' : style === 'dcu' ? '; ' : ', ';
  return { aysep, citesep };
}

/** natbib's author-year commands, the marks each needs, and its form from them (natbib.sty). */
const NAT_FORMS: Record<
  string,
  { needs: Mark[]; form(m: Marks & Pick<Form, 'afterKeys'>, name: string): Form }
> = {
  citep: {
    needs: ['open', 'close', 'aysep'],
    form: (m, n) => ({
      base: { open: m.open, fields: [n, 'year'], inner: [m.aysep], close: m.close },
      between: m.citesep,
      beforeKeys: ' ',
      afterKeys: m.afterKeys,
    }),
  },
  citet: {
    needs: ['open', 'close'],
    form: (m, n) => ({
      base: { open: '', fields: [n, 'year'], inner: [` ${m.open}`], close: m.close },
      between: m.citesep === undefined ? undefined : `${m.close}${m.citesep}`,
      afterKeys: m.afterKeys,
    }),
  },
  citealt: {
    needs: [],
    form: (m, n) => ({
      base: { open: '', fields: [n, 'year'], inner: [' '], close: '' },
      between: m.citesep,
    }),
  },
  citealp: {
    needs: ['aysep'],
    form: (m, n) => ({
      base: { open: '', fields: [n, 'year'], inner: [m.aysep], close: '' },
      between: m.citesep,
    }),
  },
  citeauthor: {
    needs: [],
    form: (_m, n) => ({ base: { open: '', fields: [n], inner: [], close: '' } }),
  },
  citeyear: {
    needs: [],
    form: () => ({ base: { open: '', fields: ['year'], inner: [], close: '' } }),
  },
  citeyearpar: {
    needs: ['open', 'close'],
    form: (m) => ({
      base: { open: m.open, fields: ['year'], inner: [], close: m.close },
      between: m.citesep,
    }),
  },
};
/** natbib's commands that have a starred form, which prints the long author list. */
const STARRED = new Set(['citep', 'citet', 'citealt', 'citealp', 'citeauthor']);

/** The marks a proven form of natbib's `\citep`, `\citet` or `\citeyearpar` shows; else null. */
function marksOf(name: string, form: Form): Partial<Marks> | null {
  const b = form.base;
  if (!b) return null;
  const between = typeof form.between === 'string' ? form.between : undefined;
  const authorYear =
    b.fields.length === 2 && b.fields[1] === 'year' && ['short', 'long'].includes(b.fields[0]);
  if (name === 'citep' && authorYear && b.open && b.close)
    return { open: b.open, close: b.close, aysep: b.inner[0], citesep: between };
  if (name === 'citet' && authorYear && b.open === '' && b.inner[0]?.startsWith(' ') && b.close) {
    const open = b.inner[0].slice(1);
    const citesep = between?.startsWith(b.close) ? between.slice(b.close.length) : undefined;
    return open ? { open, close: b.close, citesep } : null;
  }
  if (name === 'citeyearpar' && b.fields.join() === 'year' && b.open && b.close)
    return { open: b.open, close: b.close, citesep: between };
  return null;
}

/**
 * `forms` (as `citeForms` made them) with natbib's author-year commands the PDF did not prove, in
 * the form the proven ones give them: see above. `aliases`, the paper's macros that stand for one
 * natbib command, by name (`yrcite`: `citeyearpar`); `paper`, the file's LaTeX.
 */
export function withNatbib(
  forms: ReadonlyMap<string, Form>,
  cites: Readonly<Record<string, AuxCite>>,
  paper = '',
  aliases: Readonly<Record<string, string>> = {},
): Map<string, Form> {
  const out = new Map(forms);
  const proven: Partial<Marks> = {};
  let notesep: Form['afterKeys'];
  let authorYear = false;
  for (const [cmd, form] of forms) {
    // A proven citation of a number: natbib's numeric mode, or not natbib at all.
    if (form.base && form.base.fields.some((f) => f === 'number' || f === 'label')) return out;
    const name = (aliases[cmd] ?? cmd).replace(/\*$/, '');
    const m = marksOf(name, form);
    if (!m) continue;
    if (name === 'citep' || name === 'citet') {
      authorYear = true;
      const sep = form.afterKeys;
      if (sep !== undefined) notesep = notesep === undefined || notesep === sep ? sep : false;
    }
    for (const k of Object.keys(m) as Mark[]) {
      const v = m[k];
      if (v === undefined) continue;
      // Proven citations that disagree on a mark: it is not known.
      if (proven[k] !== undefined && proven[k] !== v) return out;
      proven[k] = v;
    }
  }
  if (!authorYear) return out;
  const live = paper
    .split('\n')
    .map((l) => l.replace(/(^|[^\\])%.*$/, '$1'))
    .join('\n');
  const own = /\\(?:bibpunct|setcitestyle|citestyle)(?![a-zA-Z])/.test(live);
  const stock = own ? undefined : natbibSeparators(live);
  const marks: Partial<Marks> = { ...stock, ...proven };
  for (const [name, { needs, form }] of Object.entries(NAT_FORMS)) {
    if (needs.some((k) => marks[k] === undefined)) continue;
    for (const cmd of STARRED.has(name) ? [name, `${name}*`] : [name]) {
      const known = out.get(cmd);
      if (known?.base !== undefined) continue;
      const made = form(
        { ...(marks as Marks), afterKeys: notesep ?? (stock && ', ') },
        cmd.endsWith('*') ? 'long' : 'short',
      );
      if (known?.afterKeys === false) made.afterKeys = false;
      if (made.between === undefined) delete made.between;
      // natbib can sort its keys. Author-year mode does not compress numeric ranges, but without
      // a proven order for this command, only draw keys whose order sorting would preserve.
      out.set(cmd, { ...made, keepsOrder: false, keepsRuns: true });
    }
  }
  return out;
}

/**
 * The keys of `cites` a citation may be drawn with, in the paper whose LaTeX is `paper`. Under
 * natbib's `longnamesfirst` option, a key's first citation prints its long author list and the
 * later ones the short list, but for the keys `\shortcites` names, which print the short list
 * throughout. Which citation is a key's first is the PDF's to say, so with the option set, a key
 * whose two lists differ is left out: it is not drawn, and its proven citations say nothing of a
 * form. The option is read from any line of `paper` that is not a comment: `\usepackage` of
 * natbib, or `\documentclass`, which passes its options on.
 */
export function drawableCites(
  cites: Readonly<Record<string, AuxCite>>,
  paper = '',
): Readonly<Record<string, AuxCite>> {
  if (!/^[^%\n]*\blongnamesfirst\b/m.test(paper)) return cites;
  const named = new Set(
    [...paper.matchAll(/^[^%\n]*?\\shortcites\s*\{([^{}]*)\}/gm)].flatMap((m) =>
      m[1]!.split(',').map((k) => k.trim()),
    ),
  );
  return Object.fromEntries(
    Object.entries(cites).filter(([k, c]) => {
      const f = fieldsOf(c);
      return named.has(k) || !f || f.long === f.short;
    }),
  );
}

/**
 * What the citation `src` prints by its command's form (`citeForms`) and its keys' parts, or
 * undefined where a piece it needs is not known.
 */
export function citeByForm(
  src: string,
  forms: ReadonlyMap<string, Form>,
  cites: Readonly<Record<string, AuxCite>>,
): string | undefined {
  const parts = citeParts(src);
  // natbib's \Citet, \Citep, \Citealt, \Citealp and \Citeauthor print each author list with a
  // capital first letter (\NAT@Up), which the .aux does not hold; a command named with a capital
  // is, by that convention, left to the PDF.
  if (!parts || /^[A-Z]/.test(parts.cmd)) return undefined;
  const form = forms.get(parts.cmd);
  const base = form?.base;
  if (!form || !base) return undefined;
  const keys: Fields[] = [];
  for (const k of parts.keys) {
    const f = Object.hasOwn(cites, k) ? fieldsOf(cites[k]) : null;
    if (!f || base.fields.some((name) => f[name] === undefined)) return undefined;
    keys.push(f);
  }
  let between = '';
  if (keys.length > 1) {
    if (typeof form.between !== 'string') return undefined;
    between = form.between;
    const ranks = keys.map(rankOf);
    if (ranks.every((r) => r !== undefined)) {
      if (!form.keepsOrder && !increasing(ranks as number[])) return undefined;
      if (!form.keepsRuns && runOfThree(ranks as number[])) return undefined;
    } else if (form.keepsOrder === false) return undefined;
    // natbib prints one author's years together ("Knuth, 1984, 1986"): not drawn.
    const names = base.fields.filter((f) => f === 'short' || f === 'long');
    for (let i = 1; i < keys.length; i++)
      if (names.some((f) => keys[i][f] === keys[i - 1][f])) return undefined;
  }
  let pre = '';
  if (parts.pre !== undefined) {
    const note = noteText(parts.pre);
    if (note === undefined || typeof form.beforeKeys !== 'string') return undefined;
    pre = note + form.beforeKeys;
  }
  let post = '';
  if (parts.post !== undefined) {
    const note = noteText(parts.post);
    if (note === undefined || typeof form.afterKeys !== 'string') return undefined;
    post = form.afterKeys + note;
  }
  const unit = (f: Fields) =>
    base.fields.map((name, i) => (i ? base.inner[i - 1] : '') + f[name]).join('');
  return base.open + pre + keys.map(unit).join(between) + post + base.close;
}
