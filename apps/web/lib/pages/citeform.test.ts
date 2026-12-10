import { describe, expect, test } from 'vitest';
import {
  type AuxCite,
  citeByForm,
  citeForms,
  citeParts,
  drawableCites,
  noteText,
  withNatbib,
} from './citeform';

// What pdflatex printed and pdf.js read for each citation of three small papers (CITE-AUX), and
// the .aux of each. Each citation is drawn from the others (left out of what is learnt): what the
// page would draw for it if the line map could not prove its paragraph.
const PLAIN: Record<string, AuxCite> = { knuth1984: '1', lamport1978: '2', larson2014: '3' };
const PLAIN_PRINTED: [string, string][] = [
  ['\\cite{knuth1984}', '[1]'],
  ['\\cite{knuth1984,larson2014}', '[1, 3]'],
  ['\\cite[p.~3]{lamport1978}', '[2, p. 3]'],
  ['\\cite[p.~3]{knuth1984,larson2014}', '[1, 3, p. 3]'],
];
// natbib with plainnat: author-year in square brackets.
const NAT: Record<string, AuxCite> = {
  knuth1984: { number: '1', year: '1984', short: 'Knuth' },
  lamport1978: { number: '2', year: '1978', short: 'Lamport' },
  larson2014: {
    number: '3',
    year: '2014',
    short: 'Larson et al.',
    long: 'Larson, Smith, and Jones',
  },
  mueller2001: { number: '4', year: '2001', short: 'Müller' },
};
const NAT_PRINTED: [string, string][] = [
  ['\\citep{knuth1984}', '[Knuth, 1984]'],
  ['\\citep{knuth1984,larson2014}', '[Knuth, 1984, Larson et al., 2014]'],
  ['\\citep[p.~3]{lamport1978}', '[Lamport, 1978, p. 3]'],
  // pdf.js reads the umlaut as its own character before the letter.
  ['\\citep[see][p.~3]{knuth1984,mueller2001}', '[see Knuth, 1984, M¨uller, 2001, p. 3]'],
  ['\\citet{larson2014}', 'Larson et al. [2014]'],
  ['\\citet[p.~3]{larson2014}', 'Larson et al. [2014, p. 3]'],
  ['\\citet{knuth1984,larson2014}', 'Knuth [1984], Larson et al. [2014]'],
  ['\\cite{knuth1984}', 'Knuth [1984]'],
];

const forms = (printed: [string, string][], cites: Record<string, AuxCite>) =>
  citeForms(printed, cites);
const without = (printed: [string, string][], src: string) => printed.filter(([s]) => s !== src);

describe('citeParts and noteText', () => {
  test('the command, its notes and its keys', () => {
    expect(citeParts('\\cite{a}')).toEqual({ cmd: 'cite', keys: ['a'] });
    expect(citeParts('\\cite[p.~3]{a, b}')).toEqual({
      cmd: 'cite',
      keys: ['a', 'b'],
      post: 'p.~3',
    });
    expect(citeParts('\\citep[see][]{a}')).toEqual({ cmd: 'citep', keys: ['a'], pre: 'see' });
    expect(citeParts('\\citet*[see][p.~3]{a}')).toEqual({
      cmd: 'citet*',
      keys: ['a'],
      pre: 'see',
      post: 'p.~3',
    });
    for (const odd of ['\\cite{a,}', '\\cite{}', '\\cite{\\x}', '\\cites{a}{b}', '\\cite{a}x'])
      expect(citeParts(odd), odd).toBeNull();
  });
  test('a note as printed; nothing for a macro or an empty note', () => {
    expect(noteText('p.~3')).toBe('p. 3');
    expect(noteText('pp.~3--5')).toBe('pp. 3–5');
    expect(noteText('')).toBeUndefined();
    expect(noteText('\\S~3')).toBeUndefined();
    expect(noteText('$x$')).toBeUndefined();
    // Review of #542: TeX prints curly quotes (ligature.ts), and a bare `"` by the font encoding.
    expect(noteText("Knuth's view")).toBe('Knuth’s view');
    expect(noteText("the ``ideal'' case")).toBe('the “ideal” case');
    expect(noteText('the "ideal" case')).toBeUndefined();
  });
});

describe('a citation drawn in the form proven citations of its command print', () => {
  test("LaTeX's \\cite: several keys and a note, each from the others", () => {
    for (const [src, printed] of PLAIN_PRINTED.slice(1))
      expect(citeByForm(src, forms(without(PLAIN_PRINTED, src), PLAIN), PLAIN), src).toBe(printed);
    // Keys and a note no proven citation had together.
    expect(
      citeByForm('\\cite[Ch.~2]{lamport1978,larson2014}', forms(PLAIN_PRINTED, PLAIN), PLAIN),
    ).toBe('[2, 3, Ch. 2]');
  });

  test('natbib author-year: \\citep and \\citet with several keys and notes', () => {
    // The only \\cite, the only citation with a pre note, and the only \\citet with a note or with
    // several keys are learnt from, not drawn: left out, that piece is not known.
    const ONLY = [
      '\\cite{knuth1984}',
      '\\citep[see][p.~3]{knuth1984,mueller2001}',
      '\\citet[p.~3]{larson2014}',
      '\\citet{knuth1984,larson2014}',
    ];
    for (const [src, printed] of NAT_PRINTED) {
      const drawn = citeByForm(src, forms(without(NAT_PRINTED, src), NAT), NAT);
      expect(drawn, src).toBe(ONLY.includes(src) ? undefined : printed);
    }
    const all = forms(NAT_PRINTED, NAT);
    expect(citeByForm('\\citep[cf.][Ch.~2]{lamport1978,mueller2001}', all, NAT)).toBe(
      '[cf. Lamport, 1978, Müller, 2001, Ch. 2]',
    );
    expect(citeByForm('\\citep{mueller2001}', all, NAT)).toBe('[Müller, 2001]');
    expect(citeByForm('\\citet{lamport1978}', all, NAT)).toBe('Lamport [1978]');
    expect(citeByForm('\\cite{larson2014}', all, NAT)).toBe('Larson et al. [2014]');
    // A command the PDF never proved: nothing.
    expect(citeByForm('\\citeauthor{larson2014}', all, NAT)).toBeUndefined();
  });

  // Review of #542: a starred natbib command prints the long author list, and the short one
  // where the entry has none (natbib's own fallback). Learnt from a one-author key, the form read
  // "short (year)", and \citet*{larson2014} was drawn "Larson et al. (2014)". What a real build
  // printed, with natbib round and plainnat:
  test("natbib's starred commands print the long author list, or the short one where there is none", () => {
    const printed: [string, string][] = [
      ['\\citet*{knuth1984}', 'Knuth (1984)'],
      ['\\citeauthor*{knuth1984}', 'Knuth'],
      ['\\citep*{knuth1984,larson2014}', '(Knuth, 1984; Larson, Smith, and Jones, 2014)'],
    ];
    const f = forms(printed, NAT);
    expect(citeByForm('\\citet*{larson2014}', f, NAT)).toBe('Larson, Smith, and Jones (2014)');
    expect(citeByForm('\\citeauthor*{larson2014}', f, NAT)).toBe('Larson, Smith, and Jones');
    expect(citeByForm('\\citep*{larson2014}', f, NAT)).toBe('(Larson, Smith, and Jones, 2014)');
    // Learnt the other way round, a one-author key prints its short list.
    const long = forms([['\\citet*{larson2014}', 'Larson, Smith, and Jones (2014)']], NAT);
    expect(citeByForm('\\citet*{lamport1978}', long, NAT)).toBe('Lamport (1978)');
    // The unstarred commands still print the short list.
    const short = forms([['\\citet{knuth1984}', 'Knuth (1984)']], NAT);
    expect(citeByForm('\\citet{larson2014}', short, NAT)).toBe('Larson et al. (2014)');
  });

  // Review of #542: natbib's capitalised commands print the first letter of each author list as a
  // capital (\NAT@Up), which the .aux does not hold: "van Dijk" is printed "Van Dijk". Left to
  // the PDF, as is any command named with a capital (the convention for one that capitalises).
  test("natbib's capitalised commands are left to the PDF", () => {
    const cites: Record<string, AuxCite> = {
      ...NAT,
      vandijk2001: { number: '5', year: '2001', short: 'van Dijk' },
    };
    const printed: [string, string][] = [
      ['\\Citet{knuth1984}', 'Knuth (1984)'],
      ['\\Citep{knuth1984}', '(Knuth, 1984)'],
      ['\\Citeauthor{knuth1984}', 'Knuth'],
    ];
    const f = forms(printed, cites);
    for (const cmd of ['Citet', 'Citep', 'Citeauthor'])
      expect(citeByForm(`\\${cmd}{vandijk2001}`, f, cites), cmd).toBeUndefined();
  });

  // Review of #542: under natbib's longnamesfirst, a key's first citation prints its long author
  // list and the later ones its short list; which one is first is the PDF's to say. A key whose
  // lists differ is left to the PDF there, but for those \shortcites names (short throughout).
  test("natbib's longnamesfirst: a key whose lists differ is not drawn, unless \\shortcites names it", () => {
    const paper = '\\documentclass{article}\n\\usepackage[round,longnamesfirst]{natbib}\n';
    const printed: [string, string][] = [
      // The first citation of larson2014, in the long list: it says nothing of the form.
      ['\\citet{larson2014}', 'Larson, Smith, and Jones (2014)'],
      ['\\citet{knuth1984}', 'Knuth (1984)'],
    ];
    const cites = drawableCites(NAT, paper);
    const f = forms(printed, cites);
    expect(citeByForm('\\citet{larson2014}', f, cites)).toBeUndefined();
    expect(citeByForm('\\citet{lamport1978}', f, cites)).toBe('Lamport (1978)');
    const named = drawableCites(NAT, `${paper}\\shortcites{lamport1978, larson2014}\n`);
    expect(citeByForm('\\citet{larson2014}', forms(printed.slice(1), named), named)).toBe(
      'Larson et al. (2014)',
    );
    // Without the option, or with it only in a comment, every key is drawn.
    expect(drawableCites(NAT, '\\usepackage[round]{natbib}')).toBe(NAT);
    expect(drawableCites(NAT, '% \\usepackage[longnamesfirst]{natbib}')).toBe(NAT);
  });

  test("natbib's \\citet puts a pre note inside the brackets: not drawn from \\citep's", () => {
    const printed: [string, string][] = [
      ...NAT_PRINTED,
      ['\\citet[see][]{larson2014}', 'Larson et al. [see 2014]'],
    ];
    expect(citeByForm('\\citet[see][]{knuth1984}', forms(printed, NAT), NAT)).toBeUndefined();
    // ...while its post note still is.
    expect(citeByForm('\\citet[p.~9]{knuth1984}', forms(printed, NAT), NAT)).toBe(
      'Knuth [1984, p. 9]',
    );
  });

  test('IEEEtran brackets each key: the marks between keys are learnt, not assumed', () => {
    const printed: [string, string][] = [['\\cite{a,b}', '[1], [2]']];
    const cites = { a: '1', b: '2', c: '4' };
    expect(citeByForm('\\cite{b,c}', forms(printed, cites), cites)).toBe('[2], [4]');
    expect(citeByForm('\\cite{c}', forms(printed, cites), cites)).toBe('[4]');
  });

  test('a piece no proven citation has is not drawn', () => {
    const one = forms([['\\cite{knuth1984}', '[1]']], PLAIN);
    expect(citeByForm('\\cite{larson2014}', one, PLAIN)).toBe('[3]');
    expect(citeByForm('\\cite{knuth1984,larson2014}', one, PLAIN)).toBeUndefined();
    expect(citeByForm('\\cite[p.~3]{larson2014}', one, PLAIN)).toBeUndefined();
    expect(
      citeByForm('\\cite[\\S 3]{larson2014}', forms(PLAIN_PRINTED, PLAIN), PLAIN),
    ).toBeUndefined();
    expect(citeByForm('\\cite{nokey}', forms(PLAIN_PRINTED, PLAIN), PLAIN)).toBeUndefined();
  });

  test('proven citations that disagree: that piece is not known', () => {
    const odd: [string, string][] = [
      ...PLAIN_PRINTED,
      ['\\cite{lamport1978,larson2014}', '[2; 3]'],
    ];
    const f = forms(odd, PLAIN);
    expect(citeByForm('\\cite{knuth1984,lamport1978}', f, PLAIN)).toBeUndefined();
    expect(citeByForm('\\cite[p.~4]{knuth1984}', f, PLAIN)).toBe('[1, p. 4]');
    // A word or a number around a label that is not one of its parts: not a form at all.
    expect(
      citeByForm('\\cite{lamport1978}', forms([['\\cite{knuth1984}', 'Knuth [1]']], PLAIN), PLAIN),
    ).toBeUndefined();
    expect(
      citeByForm('\\cite{lamport1978}', forms([['\\cite{knuth1984}', '[7]']], PLAIN), PLAIN),
    ).toBeUndefined();
  });

  test('the cite package sorts and compresses: several keys only in order and with no run of three', () => {
    const cites = { k: '1', l: '2', m: '3', n: '4' };
    // Its proven "[1–4]" is no form; "[1, 3]" is.
    const f = forms(
      [
        ['\\cite{n,l,m,k}', '[1–4]'],
        ['\\cite{k,m}', '[1, 3]'],
      ],
      cites,
    );
    expect(citeByForm('\\cite{k,l}', f, cites)).toBe('[1, 2]');
    expect(citeByForm('\\cite{l,k}', f, cites)).toBeUndefined();
    expect(citeByForm('\\cite{k,l,m}', f, cites)).toBeUndefined();
    // A paper whose proven citations keep the order, and a run of three: drawn as written.
    const kept = forms(
      [
        ['\\cite{m,k}', '[3, 1]'],
        ['\\cite{l,m,n}', '[2, 3, 4]'],
      ],
      cites,
    );
    expect(citeByForm('\\cite{l,k}', kept, cites)).toBe('[2, 1]');
    expect(citeByForm('\\cite{k,l,m}', kept, cites)).toBe('[1, 2, 3]');
  });

  test("natbib merges one author's years: not drawn", () => {
    const cites: Record<string, AuxCite> = {
      ...NAT,
      knuth1986: { number: '5', year: '1986', short: 'Knuth' },
    };
    expect(
      citeByForm('\\citep{knuth1984,knuth1986}', forms(NAT_PRINTED, cites), cites),
    ).toBeUndefined();
  });

  test('nothing proven, odd labels: nothing', () => {
    expect(forms([], PLAIN).size).toBe(0);
    const odd = { a: '', b: 7 as unknown as string, c: { year: '1' } as unknown as AuxCite };
    expect(
      forms(
        [
          ['\\cite{a}', '[1]'],
          ['\\cite{b}', '[7]'],
          ['\\cite{c}', '[1]'],
        ],
        odd,
      ).size,
    ).toBe(0);
  });
});

// PRINTED-INLINE: the owner's paper cites with natbib's \citep, \citet and a style's \yrcite. A
// citation of a command no proven citation showed (a \citet where the PDF proved only \citep's)
// was drawn as its key until a build printed it where it stands. natbib prints each of its
// author-year commands from the same four marks (natbib.sty), so one proven citation says how the
// others print.
describe("natbib's commands the PDF did not prove, by natbib's rules", () => {
  const nat = (printed: [string, string][], paper = '', aliases = {}) =>
    withNatbib(forms(printed, NAT), NAT, paper, aliases);

  test("one proven \\citep: the other commands, in its marks and natbib's defaults", () => {
    const f = nat([['\\citep{knuth1984}', '(Knuth, 1984)']]);
    const drawn = (src: string) => citeByForm(src, f, NAT);
    expect(drawn('\\citep{larson2014}')).toBe('(Larson et al., 2014)');
    expect(drawn('\\citet{larson2014}')).toBe('Larson et al. (2014)');
    expect(drawn('\\citet[p.~3]{larson2014}')).toBe('Larson et al. (2014, p. 3)');
    expect(drawn('\\citet*{larson2014}')).toBe('Larson, Smith, and Jones (2014)');
    expect(drawn('\\citeyearpar{larson2014}')).toBe('(2014)');
    expect(drawn('\\citeyear{larson2014}')).toBe('2014');
    expect(drawn('\\citeauthor{larson2014}')).toBe('Larson et al.');
    expect(drawn('\\citealt{larson2014}')).toBe('Larson et al. 2014');
    expect(drawn('\\citealp{larson2014}')).toBe('Larson et al., 2014');
    // Between two citations, natbib's default mark: the paper sets none of its own.
    expect(drawn('\\citet{knuth1984,larson2014}')).toBe('Knuth (1984); Larson et al. (2014)');
    expect(drawn('\\citeyearpar{knuth1984,larson2014}')).toBe('(1984; 2014)');
    // A command the PDF proved keeps its own form: a piece it never showed is not drawn.
    expect(drawn('\\citep{knuth1984,larson2014}')).toBeUndefined();
    expect(drawn('\\citep[see][]{larson2014}')).toBeUndefined();
    // natbib's capitalised commands, and \cite (natbib's \citet, or the paper's own), are not.
    expect(drawn('\\Citet{larson2014}')).toBeUndefined();
    expect(drawn('\\cite{larson2014}')).toBeUndefined();
  });

  test("plainnat, as a build printed it: every \\citet from the \\citep's alone", () => {
    const citeps = NAT_PRINTED.filter(([src]) => src.startsWith('\\citep'));
    const f = nat(citeps, '\\bibliographystyle{plainnat}');
    for (const [src, printed] of NAT_PRINTED.filter(([src]) => src.startsWith('\\citet')))
      expect(citeByForm(src, f, NAT), src).toBe(printed);
  });

  test("a mark no proven citation shows: the bibliography style's, unless the paper sets its own", () => {
    const citet: [string, string][] = [['\\citet{knuth1984}', 'Knuth [1984]']];
    const two = '\\citep{knuth1984,larson2014}';
    // natbib's plainnat style: a comma between citations.
    expect(citeByForm(two, nat(citet, '\\bibliographystyle{plainnat}'), NAT)).toBe(
      '[Knuth, 1984, Larson et al., 2014]',
    );
    // No style natbib knows (or none): its defaults.
    expect(citeByForm(two, nat(citet, '\\bibliographystyle{icmlish}'), NAT)).toBe(
      '[Knuth, 1984; Larson et al., 2014]',
    );
    // In a comment, the style says nothing.
    expect(citeByForm(two, nat(citet, '% \\bibliographystyle{plainnat}'), NAT)).toBe(
      '[Knuth, 1984; Larson et al., 2014]',
    );
    // The paper's own marks: those no proven citation showed are not known.
    for (const own of ['\\setcitestyle{aysep={}}', '\\bibpunct{[}{]}{,}{a}{}{,}']) {
      const f = nat(citet, own);
      expect(citeByForm('\\citep{larson2014}', f, NAT), own).toBeUndefined();
      expect(citeByForm(two, f, NAT), own).toBeUndefined();
      expect(citeByForm('\\citeyearpar{larson2014}', f, NAT), own).toBe('[2014]');
      expect(citeByForm('\\citeyearpar{knuth1984,larson2014}', f, NAT), own).toBeUndefined();
    }
  });

  test('a custom natbib post-note separator needs PDF evidence', () => {
    const bare: [string, string][] = [
      ['\\citep{knuth1984}', '(Knuth, 1984)'],
      ['\\citet{knuth1984}', 'Knuth (1984)'],
    ];
    const textual = '\\citet*[p.~4]{larson2014}';
    const parenthetical = '\\citep*[p.~4]{larson2014}';
    for (const preamble of ['\\setcitestyle{notesep={: }}', '\\bibpunct[: ]{(}{)}{;}{a}{,}{,}']) {
      const unknown = nat(bare, preamble);
      expect(citeByForm(textual, unknown, NAT), preamble).toBeUndefined();
      expect(citeByForm(parenthetical, unknown, NAT), preamble).toBeUndefined();
      expect(citeByForm('\\citet*{larson2014}', unknown, NAT), preamble).toBe(
        'Larson, Smith, and Jones (2014)',
      );
      const observed = nat(
        [...bare, ['\\citep[p.~3]{knuth1984}', '(Knuth, 1984: p. 3)']],
        preamble,
      );
      expect(citeByForm(textual, observed, NAT), preamble).toBe(
        'Larson, Smith, and Jones (2014: p. 4)',
      );
      expect(citeByForm(parenthetical, observed, NAT), preamble).toBe(
        '(Larson, Smith, and Jones, 2014: p. 4)',
      );
    }
    const conflicting = nat([
      ...bare,
      ['\\citep[p.~3]{knuth1984}', '(Knuth, 1984: p. 3)'],
      ['\\citep[p.~4]{knuth1984}', '(Knuth, 1984, p. 4)'],
    ]);
    expect(citeByForm(textual, conflicting, NAT)).toBeUndefined();
    expect(citeByForm('\\citet*{larson2014}', conflicting, NAT)).toBe(
      'Larson, Smith, and Jones (2014)',
    );
  });

  test('natbib package punctuation takes precedence over the bibliography style', () => {
    const textual: [string, string][] = [['\\citet{knuth1984}', 'Knuth (1984)']];
    const query = '\\citep{knuth1984,larson2014}';
    const cases = [
      ['\\usepackage[comma]{natbib}', '(Knuth, 1984, Larson et al., 2014)'],
      ['\\documentclass[comma]{article}', '(Knuth, 1984, Larson et al., 2014)'],
      [
        '\\PassOptionsToPackage{comma}{natbib}\n\\usepackage{natbib}',
        '(Knuth, 1984, Larson et al., 2014)',
      ],
      ['\\usepackage[semicolon,comma]{natbib}', '(Knuth, 1984; Larson et al., 2014)'],
      ['\\bibliographystyle{agsm}', '(Knuth 1984, Larson et al. 2014)'],
      [
        '\\usepackage[comma]{natbib}\n\\bibliographystyle{agsm}',
        '(Knuth, 1984, Larson et al., 2014)',
      ],
      [
        '\\usepackage[comma,bibstyle]{natbib}\n\\bibliographystyle{agsm}',
        '(Knuth 1984, Larson et al. 2014)',
      ],
      ['% \\usepackage[comma]{natbib}', '(Knuth, 1984; Larson et al., 2014)'],
      ['\\usepackage[comma]{otherpkg}', '(Knuth, 1984; Larson et al., 2014)'],
    ];
    for (const [paper, text] of cases)
      expect(citeByForm(query, nat(textual, paper), NAT), paper).toBe(text);
    expect(
      citeByForm(query, nat(textual, '\\PassOptionsToPackage{comma}{natbib}'), NAT),
    ).toBeUndefined();

    // The one textual citation has no separator to fall back on under custom punctuation.
    const custom = '\\usepackage[comma]{natbib}\n\\setcitestyle{citesep={:}}';
    const printed: [string, string] = ['\\citep{knuth1984}', '(Knuth, 1984)'];
    const starred = '\\citep*{knuth1984,larson2014}';
    expect(citeByForm(starred, nat([...textual, printed], custom), NAT)).toBeUndefined();
    const observed: [string, string] = [
      '\\citet{knuth1984,lamport1978}',
      'Knuth (1984): Lamport (1978)',
    ];
    expect(citeByForm(starred, nat([printed, observed], custom), NAT)).toBe(
      '(Knuth, 1984: Larson, Smith, and Jones, 2014)',
    );
  });

  test("a paper's macro for a natbib command shows its marks (\\yrcite for \\citeyearpar)", () => {
    const printed: [string, string][] = [
      ['\\citet{knuth1984}', 'Knuth (1984)'],
      ['\\yrcite{knuth1984,lamport1978}', '(1984 | 1978)'],
    ];
    const f = nat(printed, '', { yrcite: 'citeyearpar' });
    expect(citeByForm('\\citep{larson2014}', f, NAT)).toBe('(Larson et al., 2014)');
    expect(citeByForm('\\citeyearpar{larson2014}', f, NAT)).toBe('(2014)');
    const two = '\\citep{knuth1984,larson2014}';
    expect(citeByForm(two, f, NAT)).toBe('(Knuth, 1984 | Larson et al., 2014)');
    // The unknown alias alone supplies neither evidence of the mode nor marks.
    expect(nat([['\\yrcite{knuth1984}', '(1984)']]).has('citep')).toBe(false);
    // Without the alias, only the textual citation supplies marks.
    expect(citeByForm(two, nat(printed), NAT)).toBe('(Knuth, 1984; Larson et al., 2014)');
  });

  test('a printed year in square brackets does not distinguish natbib citation modes', () => {
    // Stock natbib prints [1984] in both modes; their .aux label records are identical.
    const year: [string, string][] = [['\\citeyearpar{knuth1984}', '[1984]']];
    for (const options of ['numbers', 'authoryear,square']) {
      const f = nat(year, `\\usepackage[${options}]{natbib}`);
      expect(citeByForm('\\citeyearpar{larson2014}', f, NAT), options).toBe('[2014]');
      expect(citeByForm('\\citep{larson2014}', f, NAT), options).toBeUndefined();
    }
    const f = nat([...year, ['\\citet{knuth1984}', 'Knuth [1984]']]);
    expect(citeByForm('\\citep{larson2014}', f, NAT)).toBe('[Larson et al., 2014]');
  });

  test('an inferred citation only uses an order that sorting would preserve', () => {
    const printed: [string, string][] = [['\\citet{knuth1984}', 'Knuth (1984)']];
    for (const preamble of [
      '',
      '\\usepackage[sort]{natbib}',
      '\\usepackage[sort&compress]{natbib}',
    ]) {
      const f = nat(printed, preamble);
      expect(citeByForm('\\citep{larson2014,knuth1984}', f, NAT), preamble).toBeUndefined();
      expect(citeByForm('\\citep{knuth1984,larson2014}', f, NAT), preamble).toBe(
        '(Knuth, 1984; Larson et al., 2014)',
      );
    }
    const unranked = { ...NAT, other: { number: 'other', year: '2025', short: 'Other' } };
    expect(citeByForm('\\citep{knuth1984,other}', nat(printed), unranked)).toBeUndefined();
    // A command the PDF proved keeping its keys in source order can still use that order.
    const observed = nat([
      ...printed,
      ['\\citep{larson2014,knuth1984}', '(Larson et al., 2014; Knuth, 1984)'],
    ]);
    expect(citeByForm('\\citep{larson2014,lamport1978}', observed, NAT)).toBe(
      '(Larson et al., 2014; Lamport, 1978)',
    );
  });

  test('a natbib default cannot replace a conflicting observed base', () => {
    const parenthetical: [string, string] = ['\\citep{knuth1984}', '(Knuth, 1984)'];
    const slash: [string, string] = ['\\citet{knuth1984}', 'Knuth/1984'];
    const ordinary: [string, string] = ['\\citet{lamport1978}', 'Lamport (1978)'];
    const query = '\\citet{larson2014}';
    for (const seen of [
      [slash, ordinary],
      [ordinary, slash],
    ]) {
      const f = nat([parenthetical, ...seen]);
      expect(f.get('citet')?.base).toBe(false);
      expect(citeByForm(query, f, NAT)).toBeUndefined();
    }
    expect(citeByForm(query, nat([parenthetical, slash]), NAT)).toBe('Larson et al./2014');
    expect(citeByForm(query, nat([parenthetical]), NAT)).toBe('Larson et al. (2014)');
  });

  test('nothing by rule: labels, a proven number, no proven natbib citation, marks that disagree', () => {
    const plain = forms(PLAIN_PRINTED, PLAIN);
    expect([...withNatbib(plain, PLAIN).keys()]).toEqual([...plain.keys()]);
    const none = (printed: [string, string][]) =>
      citeByForm('\\citet{larson2014}', nat(printed), NAT);
    // natbib's numbers: the .aux has the years and the authors, the PDF prints numbers.
    expect(none([['\\citep{knuth1984}', '[1]']])).toBeUndefined();
    expect(
      none([
        ['\\citep{knuth1984}', '[1]'],
        ['\\citeyearpar{knuth1984}', '(1984)'],
      ]),
    ).toBeUndefined();
    // Only commands that show no brackets.
    expect(none([['\\citeauthor{knuth1984}', 'Knuth']])).toBeUndefined();
    expect(none([])).toBeUndefined();
    // Two proven commands in other brackets.
    expect(
      none([
        ['\\citep{knuth1984}', '(Knuth, 1984)'],
        ['\\citeyearpar{lamport1978}', '[1978]'],
      ]),
    ).toBeUndefined();
    // Labels of another kind than natbib's.
    const labels = withNatbib(forms([['\\citep{a}', '(Doe, 2020)']], { a: 'Doe, 2020' }), {
      a: 'Doe, 2020',
    });
    expect(labels.has('citet')).toBe(false);
  });
});
