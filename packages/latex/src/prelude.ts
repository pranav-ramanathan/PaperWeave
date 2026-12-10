// The prelude: one line of TeX put in front of the paper's root file in every build, which
// prints TeX's own numbers for the paper into the log at \begin{document}, and the parser that
// reads them back. Pages learns a paper's look from them (DESIGN.md 4.4, decision D2).
//
// The line is
//
//   \AtBeginDocument{\typeout{PWLOOK1|name=value|...|PWEND}}
//
// \typeout writes to the log and the terminal only: it makes no box, no glue, no mark and no
// whatsit, so nothing on any page can move. Every value is a register or a font parameter read
// with \the, or an expandable test: nothing is assigned, defined or selected. It runs in LaTeX's
// \begin{document}, after the kernel's own \normalsize and the packages' begin-document code
// and before the paper's own (code given before \documentclass comes first among the paper's),
// so the current font is the body font at its normal size. (The probe's params.sh selected it
// with \normalfont\normalsize: the same values on every paper tested, but under LuaLaTeX the
// selection moved one SyncTeX record, so the line only reads.)
//
// The worker hands this code to latexmk (-usepretex), which runs TeX on
// "<PRELUDE>\input{<root>}" instead of "<root>". That string goes through a shell inside the
// sandbox, in double quotes: PRELUDE therefore holds no $, backtick, double quote, % or
// backslash that is not the start of a control word (checked by the tests).
//
// The build falls back to a build without the line on any failure (apps/workers/src/prelude.ts).

/** How each value is printed by TeX and read back here. */
type Kind = 'dimen' | 'glue' | 'int' | 'number' | 'bool' | 'text';

/** "1" when the conditional named is true, "0" otherwise. */
const ifTrue = (name: string) => `\\csname if${name}\\endcsname 1\\else 0\\fi`;
/** The value of the register, or nothing where this engine has no register of that name. */
const either = (...names: string[]) =>
  names.reduceRight((rest, name) => `\\ifdefined\\${name}\\the\\${name}\\else${rest}\\fi`, '');

/**
 * Every value the prelude prints: its name in the line, how it is read, and the TeX that prints
 * it. Lengths are in TeX points (pt), as TeX prints them. The font values are those of the
 * current font at \begin{document}: the body font at \normalsize.
 */
const FIELDS = {
  // The page and the text block (the probe's truth.sh).
  paperwidth: ['dimen', '\\the\\paperwidth'],
  paperheight: ['dimen', '\\the\\paperheight'],
  pdfpagewidth: ['dimen', either('pdfpagewidth', 'pagewidth')],
  pdfpageheight: ['dimen', either('pdfpageheight', 'pageheight')],
  hoffset: ['dimen', '\\the\\hoffset'],
  voffset: ['dimen', '\\the\\voffset'],
  textwidth: ['dimen', '\\the\\textwidth'],
  textheight: ['dimen', '\\the\\textheight'],
  columnsep: ['dimen', '\\the\\columnsep'],
  columnwidth: ['dimen', '\\the\\columnwidth'],
  twocolumn: ['bool', ifTrue('@twocolumn')],
  oddsidemargin: ['dimen', '\\the\\oddsidemargin'],
  evensidemargin: ['dimen', '\\the\\evensidemargin'],
  twoside: ['bool', ifTrue('@twoside')],
  topmargin: ['dimen', '\\the\\topmargin'],
  headheight: ['dimen', '\\the\\headheight'],
  headsep: ['dimen', '\\the\\headsep'],
  footskip: ['dimen', '\\the\\footskip'],
  topskip: ['glue', '\\the\\topskip'],
  // \flushbottom makes \@textbottom \relax; \raggedbottom makes it a skip.
  flushbottom: ['bool', '\\expandafter\\ifx\\csname @textbottom\\endcsname\\relax 1\\else 0\\fi'],
  // The body text.
  fsize: ['number', '\\csname f@size\\endcsname'],
  baselineskip: ['glue', '\\the\\baselineskip'],
  parindent: ['dimen', '\\the\\parindent'],
  parskip: ['glue', '\\the\\parskip'],
  hsize: ['dimen', '\\the\\hsize'],
  // Space around displays, floats and footnotes.
  abovedisplayskip: ['glue', '\\the\\abovedisplayskip'],
  belowdisplayskip: ['glue', '\\the\\belowdisplayskip'],
  textfloatsep: ['glue', '\\the\\textfloatsep'],
  floatsep: ['glue', '\\the\\floatsep'],
  intextsep: ['glue', '\\the\\intextsep'],
  footnotesep: ['dimen', '\\the\\footnotesep'],
  // A list of the first level: the space around it, between its items, between paragraphs of an
  // item, and its left margin. A list takes them from \@listi when it starts. The line only
  // reads, so it reads the registers: LaTeX's size files and the classes tested set them by
  // running \@listi as they load (article, amsart, acmart; a style that sets only the margin in
  // its own \@listi keeps them as the size file left them).
  // IEEEtran's sets \topsep only when a list starts (6pt outside, 2pt in a list: TeX image).
  topsep: ['glue', '\\the\\topsep'],
  itemsep: ['glue', '\\the\\itemsep'],
  parsep: ['glue', '\\the\\parsep'],
  leftmargini: ['dimen', '\\the\\leftmargini'],
  // How TeX breaks paragraphs and pages (the probe's params.sh).
  tolerance: ['int', '\\the\\tolerance'],
  pretolerance: ['int', '\\the\\pretolerance'],
  hyphenpenalty: ['int', '\\the\\hyphenpenalty'],
  exhyphenpenalty: ['int', '\\the\\exhyphenpenalty'],
  linepenalty: ['int', '\\the\\linepenalty'],
  adjdemerits: ['int', '\\the\\adjdemerits'],
  doublehyphendemerits: ['int', '\\the\\doublehyphendemerits'],
  finalhyphendemerits: ['int', '\\the\\finalhyphendemerits'],
  emergencystretch: ['dimen', '\\the\\emergencystretch'],
  lefthyphenmin: ['int', '\\the\\lefthyphenmin'],
  righthyphenmin: ['int', '\\the\\righthyphenmin'],
  clubpenalty: ['int', '\\the\\clubpenalty'],
  widowpenalty: ['int', '\\the\\widowpenalty'],
  brokenpenalty: ['int', '\\the\\brokenpenalty'],
  interlinepenalty: ['int', '\\the\\interlinepenalty'],
  parfillskip: ['glue', '\\the\\parfillskip'],
  // The body font: its name, word space (\fontdimen2-4), x-height, quad, extra space after a
  // sentence, the hyphen's width (character 45) and the space factor of a full stop (character
  // 46; 1000 under \frenchspacing).
  font: ['text', '\\fontname\\font'],
  space: ['dimen', '\\the\\fontdimen2\\font'],
  stretch: ['dimen', '\\the\\fontdimen3\\font'],
  shrink: ['dimen', '\\the\\fontdimen4\\font'],
  xheight: ['dimen', '\\the\\fontdimen5\\font'],
  quad: ['dimen', '\\the\\fontdimen6\\font'],
  extraspace: ['dimen', '\\the\\fontdimen7\\font'],
  hyphenwidth: ['dimen', '\\the\\fontcharwd\\font45'],
  sfcode: ['int', '\\the\\sfcode46'],
  // The hyphenation patterns in use, and babel's or polyglossia's name for the language.
  language: ['int', '\\the\\language'],
  languagename: ['text', '\\ifdefined\\languagename\\languagename\\fi'],
  // Which engine ran.
  engine: [
    'text',
    '\\ifdefined\\XeTeXversion xetex\\else\\ifdefined\\directlua luatex\\else pdftex\\fi\\fi',
  ],
} as const satisfies Record<string, readonly [Kind, string]>;

/** A skip as TeX prints it: "12.0pt plus 2.0pt minus 1.0pt", "0.0pt plus 1.0fil". */
export type Glue = {
  width: number;
  stretch: number;
  /** 'pt' for finite stretch; 'fil', 'fill' or 'filll' for infinite. */
  stretchUnit: GlueUnit;
  shrink: number;
  shrinkUnit: GlueUnit;
};
export type GlueUnit = 'pt' | 'fil' | 'fill' | 'filll';

type Value = {
  dimen: number;
  glue: Glue;
  int: number;
  number: number;
  bool: boolean;
  text: string;
};
type Field = keyof typeof FIELDS;

/**
 * TeX's numbers for one build, as the prelude printed them. A value TeX printed in a form that
 * does not parse, or that this engine does not have, is left out. Lengths are TeX points.
 */
export type Prelude = { -readonly [K in Field]?: Value[(typeof FIELDS)[K][0]] };

/** The names of the values, in the order the line prints them. */
export const PRELUDE_FIELDS = Object.keys(FIELDS) as Field[];

/** What starts the line in the log; the number is the line's version. */
const MARK = 'PWLOOK1';
const END = 'PWEND';

/** The prelude: TeX code that goes in front of \input{<root>}. */
export const PRELUDE =
  '\\AtBeginDocument{\\typeout{' +
  [MARK, ...PRELUDE_FIELDS.map((name) => `${name}=${FIELDS[name][1]}`), END].join('|') +
  '}}';

const NUMBER = String.raw`-?(?:\d+\.?\d*|\.\d+)`;
const DIMEN = new RegExp(`^(${NUMBER})pt$`);
const GLUE = new RegExp(
  `^(${NUMBER})pt(?: plus (${NUMBER})(pt|fil|fill|filll))?(?: minus (${NUMBER})(pt|fil|fill|filll))?$`,
);

function read<K extends Kind>(kind: K, text: string): Value[K] | undefined {
  const t = text.trim();
  let v: Value[Kind] | undefined;
  switch (kind) {
    case 'dimen': {
      const m = DIMEN.exec(t);
      v = m ? Number(m[1]) : undefined;
      break;
    }
    case 'glue': {
      const m = GLUE.exec(t);
      v = m
        ? {
            width: Number(m[1]),
            stretch: m[2] === undefined ? 0 : Number(m[2]),
            stretchUnit: (m[3] ?? 'pt') as GlueUnit,
            shrink: m[4] === undefined ? 0 : Number(m[4]),
            shrinkUnit: (m[5] ?? 'pt') as GlueUnit,
          }
        : undefined;
      break;
    }
    case 'int':
      v = /^-?\d+$/.test(t) ? Number(t) : undefined;
      break;
    case 'number':
      v = new RegExp(`^${NUMBER}$`).test(t) ? Number(t) : undefined;
      break;
    case 'bool':
      v = t === '1' ? true : t === '0' ? false : undefined;
      break;
    case 'text':
      v = t === '' ? undefined : t;
      break;
  }
  return v as Value[K] | undefined;
}

/**
 * The prelude's lines in a TeX log: each runs from a line that starts with the mark to "|PWEND"
 * at the end of a line. TeX wraps a long line by putting a newline into it (at max_print_line,
 * which the sandbox sets high enough that it does not), so newlines inside are taken out. The
 * command line TeX echoes at the top of the log ("**\AtBeginDocument{...") holds the code, not
 * the values, and does not start with the mark.
 */
function lines(log: string): string[] {
  return [...log.matchAll(new RegExp(`^${MARK}\\|([^]*?)\\|${END}\\r?$`, 'gm'))].map((m) =>
    m[1].replace(/\r?\n/g, ''),
  );
}

/** How many prelude lines a log holds. A build that ran the prelude once has exactly one. */
export function preludeLines(log: string): number {
  return lines(log).length;
}

/**
 * TeX's numbers from a build's log, or undefined unless the log holds exactly one prelude line
 * (none: the prelude was not in the build or \begin{document} was never reached; more than one:
 * something ran the hook again, and which line holds is not known).
 */
export function parsePrelude(log: string): Prelude | undefined {
  const found = lines(log);
  if (found.length !== 1) return undefined;
  const out: Record<string, unknown> = {};
  for (const part of found[0].split('|')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const name = part.slice(0, eq);
    if (!Object.hasOwn(FIELDS, name)) continue;
    const value = read(FIELDS[name as Field][0], part.slice(eq + 1));
    if (value !== undefined) out[name] = value;
  }
  return out as Prelude;
}
