// Pages, citations and references (P26): what each shows (the build's print, else what the latest
// build's labels say it prints, else a placeholder: PRINTED-INLINE), which command text may
// replace one, and how the feed asks each build what it printed.
import { model, projector, schema } from '@paperweave/bridge';
import { type LineMap, macroRegistry, mathMacros, parse } from '@paperweave/latex';
import { Decoration } from '@tiptap/pm/view';
import { describe, expect, test, vi } from 'vitest';
import type { Bibliography } from '../bibliography';
import type { Numbers } from '../numbers';
import { drawnAgain } from './features/cites';
import { citeKeys, citeKind, citeShown } from './nodes/cite';
import { type AtomEnv, createAtoms, oneCommand } from './nodes/command';
import { commandKind, commandShown, isCommandNode } from './nodes/rawcmd';
import { refKeys, refShown } from './nodes/ref';
import { type FeedDeps, printedFeed } from './printedfeed';

// What a build printed is read in printed.ts, tested there; the feed is tested on what it does
// with the answers: which builds it asks about, when it says it has them, and what it keeps.
const answers: Map<string, Run>[] = [];
vi.mock('./printed', async (actual) => {
  const printed = await actual<typeof import('./printed')>();
  return {
    ...printed,
    pagesNeeded: () => new Set([1]),
    printedReading: (map: LabelledMap) => {
      const runs = answers.shift() ?? new Map();
      return { runs, cite: printed.citeTyper(map, runs) };
    },
  };
});
import type { LabelledMap, Run } from './printed';
const run = (text: string, mono = false): Run => ({ text, mono });
import type { Heard } from './settle';
import type { Here } from './carry';
import type { Build } from '@paperweave/server';

const NONE: Bibliography = { entries: {}, known: false };
const BIB: Bibliography = { entries: { knuth84: 'Knuth 1984. The TeXbook' }, known: true };
const NO_NUMBERS: Numbers = { labels: {}, known: false, stale: false };
const NUMBERS: Numbers = {
  labels: { 'sec:a': { number: '2', page: '3' }, 'eq:1': { number: '1', page: '2' } },
  known: true,
  stale: false,
};

test('the breaker and citation view use the part width and text scale together', async () => {
  // Nimbus Roman advances at 10 px. The ellipsis is wider than the single digit it stands for.
  const size = 10;
  const long = '(All the authors of the long cited paper, 2019)';
  const boxed = '(The authors of another cited paper, 2020)';
  const widths: Record<string, number> = {
    '[1]': 11.66,
    '[…]': 16.66,
    '[123456]': 36.66,
    '…': 10,
    '(…)': 16.66,
    [long]: 400,
    [boxed]: 300,
  };
  let fontsArrived = () => {};
  class Element {
    className = '';
    textContent = '';
    attributes = new Map<string, string>();
    classList = { add() {} };
    style = { width: '', paddingLeft: '', paddingRight: '', getPropertyValue: () => '' };
    append() {}
    remove() {}
    setAttribute(name: string, value: string) {
      this.attributes.set(name, value);
    }
    replaceChildren(...children: (Element | string)[]) {
      this.textContent = children
        .map((child) => (typeof child === 'string' ? child : child.textContent))
        .join('');
    }
    getBoundingClientRect() {
      const padding = [this.style.paddingLeft, this.style.paddingRight];
      return {
        width:
          (this.style.width ? size * parseFloat(this.style.width) : widths[this.textContent]) +
          size * padding.reduce((w, p) => w + (parseFloat(p) || 0), 0),
      };
    }
  }
  vi.stubGlobal('document', {
    createElement: () => new Element(),
    createTextNode: (text: string) => text,
    head: new Element(),
    fonts: {
      addEventListener: (_type: string, notify: () => void) => {
        fontsArrived = notify;
      },
    },
  });
  vi.stubGlobal('getComputedStyle', () => ({ fontSize: `${size}px` }));
  try {
    const printed = new Map([
      ['\\cite{a}', '[1]'],
      ['\\citep{b}', '[123456]'],
      ['\\citet{long}', long],
    ]);
    const atoms = createAtoms(
      {
        root: new Element() as unknown as HTMLElement,
        nonce: '',
        bridge: {} as AtomEnv['bridge'],
        editable: () => false,
        source: () => 0,
        version: () => 0,
        resize: () => {},
        colW: 312,
      },
      [
        citeKind(
          () => printed,
          () => NONE,
        ),
        commandKind(
          () => new Map([['\\alias{printed}', { text: boxed, mono: false, em: 40 }]]),
          () => ({ '\\alias': '\\citep{#1}' }),
          (src, target) => citeShown(src, printed, NONE, () => long, target),
        ),
      ],
    );
    const draw = atoms.nodeViews.cite;
    for (const [src, width] of [
      ['\\cite{new}', 16.66],
      ['\\citep{new}', 36.66],
    ] as const) {
      const node = schema.nodes.cite.create({ src });
      const view = draw(node, {} as Parameters<typeof draw>[1], () => 0);
      const mark = view.dom as HTMLElement;
      expect(mark.textContent).toBe('[…]');
      expect(mark.getBoundingClientRect().width).toBeCloseTo(width);
      expect(atoms.widths.cite(node)).toBeCloseTo(mark.getBoundingClientRect().width);
      if (src.startsWith('\\citep')) {
        widths['[123456]'] = 26.66;
        fontsArrived();
        expect(mark.getBoundingClientRect().width).toBeCloseTo(26.66);
        expect(atoms.widths.cite(node)).toBeCloseTo(mark.getBoundingClientRect().width);
      }
    }
    const node = schema.nodes.cite.create({ src: '\\citet{long}' });
    const view = draw(node, {} as Parameters<typeof draw>[1], () => 0);
    const mark = view.dom as unknown as Element;
    expect(mark.textContent).toBe('…');
    expect(mark.attributes.get('aria-label')).toContain(long);
    expect(atoms.widths.cite(node)).toBe(mark.getBoundingClientRect().width);
    expect(atoms.widths.cite(node)).toBe(10);
    expect(atoms.notAsBuilt(node)).toContain('too wide');

    const next = schema.nodes.cite.create({ src: '\\citet{new}' });
    const pending = draw(next, {} as Parameters<typeof draw>[1], () => 0).dom as HTMLElement;
    expect(pending.textContent).toBe('(…)');
    expect(atoms.widths.cite(next)).toBe(16.66);

    expect(atoms.widths.cite(node, 1, 648)).toBe(400);
    await Promise.resolve();
    expect(mark.textContent).toBe(long);
    expect(atoms.widths.cite(node)).toBe(400);
    expect(atoms.notAsBuilt(node)).toBeNull();

    expect(atoms.widths.cite(node, 0.75, 279)).toBe(7.5);
    await Promise.resolve();
    expect(mark.textContent).toBe('…');
    expect(atoms.widths.cite(node)).toBe(7.5);
    expect(atoms.notAsBuilt(node)).toContain('too wide');

    expect(atoms.widths.cite(node, 0.65, 279)).toBe(260);
    await Promise.resolve();
    expect(mark.textContent).toBe(long);
    expect(atoms.notAsBuilt(node)).toBeNull();

    expect(atoms.widths.cite(node, 1, 312)).toBe(10);
    await Promise.resolve();
    expect(mark.textContent).toBe('…');

    widths[long] = 95;
    fontsArrived();
    expect(mark.textContent).toBe(long);
    expect(atoms.widths.cite(node)).toBe(95);
    expect(atoms.notAsBuilt(node)).toBeNull();

    const parts = { text: long, head: '(All the authors', tail: 'of the long cited paper, 2019)' };
    const tail = Decoration.node(
      0,
      1,
      { 'data-citation-tail': parts.tail },
      { citationTail: parts },
    );
    view.update!(node, [tail], {} as Parameters<NonNullable<typeof view.update>>[2]);
    expect(mark.textContent).toBe(parts.tail);
    expect(mark.attributes.get('aria-label')).toContain(long);
    view.update!(node, [], {} as Parameters<NonNullable<typeof view.update>>[2]);
    expect(mark.textContent).toBe(long);

    widths[long] = 400;
    fontsArrived();
    const aliasView = atoms.sharedNodeViews.raw_inline;
    for (const [src, label] of [
      ['\\alias{inferred}', long],
      ['\\alias{printed}', boxed],
    ]) {
      const alias = schema.nodes.raw_inline.create({ src });
      const dom = aliasView(alias, {} as Parameters<typeof aliasView>[1], () => 0)!
        .dom as unknown as Element;
      expect(atoms.sharedWidths.raw_inline(alias, 1, 312)).toBe(10);
      expect(dom.textContent).toBe('…');
      expect(dom.attributes.get('aria-label')).toContain(label);
      expect(dom.style.width).toBe('');
      expect(atoms.notAsBuilt(alias)).toContain('too wide');
      expect(atoms.sharedWidths.raw_inline(alias, 1, 648)).toBe(400);
      await Promise.resolve();
      expect(dom.textContent).toBe(label);
      expect(atoms.notAsBuilt(alias) ?? '').not.toContain('too wide');
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('citations', () => {
  test('the keys are those of the last brace group', () => {
    expect(citeKeys('\\cite{a, b}')).toEqual(['a', 'b']);
    expect(citeKeys('\\citep[see][p.~3]{knuth84}')).toEqual(['knuth84']);
    expect(citeKeys('\\cite')).toEqual([]);
  });

  // PRINTED-INLINE: before a build a citation was its keys, muted: LaTeX the PDF never shows.
  // It is now a mark in the text's colour, its mark alone until a citation of its command has been
  // printed (the test below): as wide as its keys, it ran a line TeX had set past its column.
  test('before a build, a placeholder of its mark alone; after one, what it printed', () => {
    expect(citeShown('\\cite{a,b}', new Map(), NONE)).toEqual({
      text: '…',
      how: 'pending',
      says: 'a, b',
    });
    const printed = new Map([['\\cite{a,b}', '[1, 2]']]);
    expect(citeShown('\\cite{a,b}', printed, NONE).text).toBe('[1, 2]');
    expect(citeShown('\\cite{a,b}', printed, NONE).how).toBe('build');
  });

  test('a key the bibliography does not have is "[?]", as TeX prints it', () => {
    expect(citeShown('\\cite{nobody}', new Map(), BIB)).toMatchObject({
      text: '[?]',
      how: 'unknown',
    });
    // One that is there, or only some of them: not built yet (PRINTED-INLINE: a placeholder,
    // where the keys stood in).
    expect(citeShown('\\cite{knuth84}', new Map(), BIB).how).toBe('pending');
    expect(citeShown('\\cite{knuth84,nobody}', new Map(), BIB).how).toBe('pending');
  });

  // PRINTED-INLINE (the owner, 9 December: the PDF has no LaTeX in it). A citation written since
  // the last build, or in a paragraph the line map could not prove, was drawn as its key, muted.
  test('not printed where it stands: as the latest build says it prints, the print first', () => {
    const typed = (src: string) => (src === '\\citep{roe21}' ? '(Roe, 2021)' : undefined);
    expect(citeShown('\\citep{roe21}', new Map(), BIB, typed)).toEqual({
      text: '(Roe, 2021)',
      how: 'build',
      says: 'roe21',
    });
    const printed = new Map([['\\citep{roe21}', '(Roe, 2022)']]);
    expect(citeShown('\\citep{roe21}', printed, BIB, typed).text).toBe('(Roe, 2022)');
    // A key the bibliography does not have is still "[?]".
    expect(citeShown('\\citep{nobody}', new Map(), BIB, typed).how).toBe('unknown');
  });

  test('not built and not known: a placeholder as wide as a printed citation of its command', () => {
    const printed = new Map([
      ['\\ref{sec:a}', 'Section 2'],
      ['\\citet{doe20}', 'Doe (2020)'],
      ['\\citep{doe20}', '(Doe, 2020)'],
      ['\\citep{doe20,roe21}', '(Doe, 2020; Roe, 2021)'],
      ['\\cite{doe20}', '[1]'],
    ]);
    // Of its command and its number of keys, between the brackets it is printed in.
    expect(citeShown('\\citep{new1}', printed, NONE)).toEqual({
      text: '(…)',
      how: 'pending',
      says: 'new1',
      room: '(Doe, 2020)',
    });
    expect(citeShown('\\citep{new1,new2}', printed, NONE).room).toBe('(Doe, 2020; Roe, 2021)');
    expect(citeShown('\\citep{new1,new2,new3}', printed, NONE).room).toBe('(Doe, 2020)');
    expect(citeShown('\\cite{new1}', printed, NONE)).toMatchObject({ text: '[…]', room: '[1]' });
    // Not printed in brackets: the mark alone, as wide as the print.
    expect(citeShown('\\citet{new1}', printed, NONE)).toMatchObject({
      text: '…',
      room: 'Doe (2020)',
    });
    // No citation of its command printed: nothing says how wide it will be, its mark alone.
    expect(citeShown('\\citeauthor{new1}', printed, NONE)).toEqual({
      text: '…',
      how: 'pending',
      says: 'new1',
    });
  });

  test('\\nocite prints nothing', () => {
    expect(citeShown('\\nocite{a}', new Map(), NONE)).toMatchObject({ text: '', how: 'quiet' });
  });
});

describe('references', () => {
  test('the keys, a range naming two', () => {
    expect(refKeys('\\ref{a}')).toEqual(['a']);
    expect(refKeys('\\cref{a,b}')).toEqual(['a', 'b']);
    expect(refKeys('\\crefrange{a}{b}')).toEqual(['a', 'b']);
    expect(refKeys('\\ref*{a}')).toEqual(['a']);
  });

  test('before a build, the key', () => {
    expect(refShown('\\ref{sec:a}', new Map(), NO_NUMBERS)).toMatchObject({
      text: 'sec:a',
      how: 'key',
    });
  });

  test("the build's print wins; else the .aux's number, or ?? as TeX prints it", () => {
    expect(
      refShown('\\autoref{sec:a}', new Map([['\\autoref{sec:a}', 'Section 2']]), NUMBERS),
    ).toMatchObject({
      text: 'Section 2',
      how: 'build',
    });
    expect(refShown('\\ref{sec:a}', new Map(), NUMBERS).text).toBe('2');
    expect(refShown('\\eqref{eq:1}', new Map(), NUMBERS).text).toBe('(1)');
    expect(refShown('\\pageref{sec:a}', new Map(), NUMBERS).text).toBe('3');
    expect(refShown('\\ref{gone}', new Map(), NUMBERS)).toMatchObject({
      text: '??',
      how: 'unknown',
    });
    expect(refShown('\\eqref{gone}', new Map(), NUMBERS).text).toBe('(??)');
    // A command whose print is not the .aux's own words is not guessed.
    expect(refShown('\\autoref{sec:a}', new Map(), NUMBERS)).toMatchObject({
      text: 'sec:a',
      how: 'key',
    });
  });
});

describe('cleveref and autoref from the .aux (ICML-TEXT)', () => {
  // The ICML 2026 example's labels, as auxLabels reads them, and what its PDF proved for some.
  const ICML: Numbers = {
    labels: {
      'author info': { number: '2.3', page: '2', cref: 'subsection', autoref: 'subsection' },
      'def:inj': { number: '2.1', page: '4', cref: 'definition', autoref: 'theorem' },
      'ass:xfinite': { number: '2.6', page: '4', cref: 'assumption', autoref: 'theorem' },
      'ass:other': { number: '2.7', page: '4', cref: 'assumption', autoref: 'theorem' },
      'alg:example': { number: '1', page: '4', cref: 'algorithm', autoref: 'algorithm' },
      'eq:1': { number: '3', page: '4', cref: 'equation', autoref: 'equation' },
      'thm:big': { number: '2.4', page: '4', cref: 'theorem', autoref: 'theorem' },
      'fig:h': { number: '1', page: '3', cref: 'figure', autoref: 'figure' },
      mine: { number: '7', page: '5', cref: 'claimx' },
    },
    known: true,
    stale: false,
  };
  const proven = new Map([
    ['\\cref{author info}', 'Section 2.3'],
    ['\\cref{def:inj}', 'Definition 2.1'],
    ['\\cref{ass:xfinite}', 'Assumption 2.6'],
    ['\\autoref{def:inj}', 'Theorem 2.1'],
  ]);

  test("a counter the PDF named for the same command: that name and the .aux's number", () => {
    expect(refShown('\\cref{ass:other}', new Map(), ICML).how).toBe('key');
    // Learned from \cref{ass:xfinite}: a counter cleveref does not name itself.
    expect(refShown('\\cref{ass:other}', proven, ICML)).toEqual({
      text: 'Assumption 2.7',
      how: 'build',
      says: 'ass:other',
    });
    // autoref: hyperref's counter; the definition is a `theorem` to it.
    expect(refShown('\\autoref{thm:big}', proven, ICML)).toMatchObject({
      text: 'Theorem 2.4',
      how: 'build',
    });
  });

  test("cleveref's own names, in the spelling every proven name agrees with", () => {
    // `capitalise,noabbrev`, as the PDF's "Section 2.3" and "Definition 2.1" say.
    expect(refShown('\\cref{alg:example}', proven, ICML)).toEqual({
      text: 'Algorithm 1',
      how: 'build',
      says: 'alg:example',
    });
    // `noabbrev` or not is told only by an equation's or a figure's name.
    expect(refShown('\\cref{eq:1}', proven, ICML).how).toBe('key');
    const figure = new Map([...proven, ['\\cref{fig:h}', 'Figure 1']]);
    expect(refShown('\\cref{eq:1}', figure, ICML).text).toBe('Equation (3)');
    // The default spelling: lower case, abbreviated.
    const lower = new Map([
      ['\\cref{author info}', 'section 2.3'],
      ['\\cref{fig:h}', 'fig. 1'],
    ]);
    expect(refShown('\\cref{eq:1}', lower, ICML).text).toBe('eq. (3)');
    expect(refShown('\\cref{alg:example}', lower, ICML).text).toBe('algorithm 1');
    // \Cref is told by \Cref's prints only.
    expect(refShown('\\Cref{alg:example}', proven, ICML).how).toBe('key');
    // A name that disagrees with every spelling (a paper's own \crefname): not guessed.
    const own = new Map([['\\cref{author info}', 'Sec. 2.3']]);
    expect(refShown('\\cref{alg:example}', own, ICML).how).toBe('key');
  });

  test('not known: the key; a label the build does not have: ??', () => {
    // Nothing proven for \cref, a counter cleveref does not name, several labels, no autoref name.
    expect(refShown('\\cref{alg:example}', new Map(), ICML).how).toBe('key');
    expect(refShown('\\cref{mine}', proven, ICML).how).toBe('key');
    expect(refShown('\\cref{alg:example,def:inj}', proven, ICML).how).toBe('key');
    expect(refShown('\\autoref{alg:example}', proven, ICML).how).toBe('key');
    expect(refShown('\\cref{gone}', proven, ICML)).toMatchObject({ text: '??', how: 'unknown' });
    // A build made before the counters were read.
    expect(refShown('\\cref{sec:a}', proven, NUMBERS).how).toBe('key');
  });
});

describe('the command that replaces one', () => {
  test('one citation or reference by itself, nothing else', () => {
    expect(oneCommand('\\cite{a}')).toBe(true);
    expect(oneCommand('\\citep[see][p.~3]{a,b}')).toBe(true);
    expect(oneCommand('\\ref{x}')).toBe(true);
    expect(oneCommand('\\autoref{x}')).toBe(true);
    expect(oneCommand('\\cite{a} and more')).toBe(false);
    expect(oneCommand('\\cite{a}\\cite{b}')).toBe(false);
    expect(oneCommand('\\cite{a')).toBe(false);
    expect(oneCommand(' \\cite{a}')).toBe(false);
    expect(oneCommand('')).toBe(false);
    expect(oneCommand('words')).toBe(false);
    expect(oneCommand('$x$')).toBe(false);
    expect(oneCommand('\\cite{a}\n\n\\cite{b}')).toBe(false);
  });
});

describe('any other inline command (G1)', () => {
  const runs = new Map<string, Run>([
    ['\\method{}', { text: 'Weave', mono: false }],
    ['\\lstinline|q.len|', { text: 'q.len', mono: true }],
    ['\\model{}', { text: 'CellFormer', mono: false, em: 5.78 }],
  ]);

  test('before a build its LaTeX stands in, as the page has always drawn it; after, what printed', () => {
    expect(commandShown('\\method{}', new Map())).toEqual({
      text: '\\method{}',
      how: 'source',
      says: '\\method{}',
    });
    expect(commandShown('\\method{}', runs)).toEqual({
      text: 'Weave',
      how: 'build',
      says: '\\method{}',
      mono: false,
    });
    expect(commandShown('\\lstinline|q.len|', runs).mono).toBe(true);
    // The width the PDF gave it, where the build told it (G1-F18): drawn as one box that wide.
    expect(commandShown('\\model{}', runs)).toEqual({
      text: 'CellFormer',
      how: 'build',
      says: '\\model{}',
      mono: false,
      em: 5.78,
    });
    // Not told by the build: still its LaTeX.
    expect(commandShown('\\other{}', runs).how).toBe('source');
  });

  test('a logo is spelled as TeX writes it, the PDF line having lost its raised A (ICML-TEXT)', () => {
    const logos = new Map<string, Run>([
      ['\\LaTeX', { text: 'LTEX', mono: false, em: 2.07 }],
      ['\\TeX', { text: 'TEX', mono: false }],
      ['\\LaTeXe', { text: 'LTEX2', mono: false }],
    ]);
    expect(commandShown('\\LaTeX', logos)).toEqual({
      text: 'LaTeX',
      how: 'build',
      says: '\\LaTeX',
      mono: false,
      em: 2.07,
      logo: true,
    });
    expect(commandShown('\\TeX', logos).text).toBe('TeX');
    expect(commandShown('\\LaTeXe', logos).text).toBe('LaTeX2ε');
    // PRINTED-INLINE: before a build, set by the page as the kernel sets it (where its LaTeX stood
    // in, as for any command).
    expect(commandShown('\\LaTeX', new Map())).toEqual({
      text: 'LaTeX',
      how: 'typeset',
      says: '\\LaTeX',
      logo: true,
    });
  });

  // PRINTED-INLINE (the owner's ICML paper, sheet 3): a command no build had printed, or whose
  // print the line map could not read (a raised mark is off its line; an address holds a full
  // stop), was drawn as its LaTeX: `\textsuperscript{*}` nineteen characters wide where TeX set one
  // small star, and the line ran on into the next column.
  test('not printed: set by the page as LaTeX sets it, where it knows how', () => {
    const none = new Map<string, Run>();
    const shown = (src: string, macros?: Record<string, string>) => commandShown(src, none, macros);
    expect(shown('\\textsuperscript{*}')).toEqual({
      text: '*',
      how: 'typeset',
      says: '\\textsuperscript{*}',
      sup: true,
    });
    expect(shown('\\textsubscript{2}')).toMatchObject({ text: '2', sub: true });
    expect(shown('\\url{http://pages.example/v1.2/}')).toEqual({
      text: 'http://pages.example/v1.2/',
      how: 'typeset',
      says: '\\url{http://pages.example/v1.2/}',
      mono: true,
    });
    expect(shown('\\verb|--draft|')).toMatchObject({ text: '--draft', mono: true });
    expect(shown('\\verb*|a b|').text).toBe('a␣b');
    expect(shown('\\href{http://a.example}{the site}')).toMatchObject({ text: 'the site' });
    expect(shown('\\href{http://a.example}{the site}').mono).toBeUndefined();
    expect(shown('\\lstinline|q.len|')).toMatchObject({ text: 'q.len' });
    expect(shown('\\mintinline{python}{x = 1}')).toMatchObject({ text: 'x = 1', mono: true });
    expect(shown('\\dag').text).toBe('†');
    expect(shown('\\textless{}').text).toBe('<');
    // Nothing for what prints nothing where it stands: it takes no room (ICML's appendix).
    for (const src of ['\\newpage', '\\appendix', '\\onecolumn', '\\pagebreak[4]', '\\clearpage{}'])
      expect(shown(src), src).toEqual({ text: '', how: 'quiet', says: src });
    expect(shown('\\newpage x').how).toBe('source');
    // A face around any of them: in its face (macroface.ts).
    expect(shown('\\textsf{Ward}')).toMatchObject({ text: 'Ward', how: 'typeset' });
    expect(shown('\\texttt{\\textsuperscript{a}}')).toMatchObject({
      text: 'a',
      sup: true,
      mono: true,
    });
    // A paper's macro, through its body.
    const macros = { '\\email': '\\texttt{#1}', '\\ours': 'Weave', '\\eq': '\\textsuperscript{*}' };
    expect(shown('\\email{a@b.example}', macros)).toMatchObject({
      text: 'a@b.example',
      mono: true,
    });
    expect(shown('\\ours{}', macros)).toMatchObject({ text: 'Weave', how: 'typeset' });
    expect(shown('\\eq', macros)).toMatchObject({ text: '*', sup: true });
    // In the typewriter face, as wide as the build set its typewriter characters where it proved
    // how wide (seven in 4.2 em: 0.6 em each, Courier's); a raised one is not.
    const proven = new Map<string, Run>([
      ['\\verb|--draft|', { text: '--draft', mono: true, em: 4.2 }],
      ['\\method{}', { text: 'Weave', mono: false, em: 2.9 }],
    ]);
    expect(commandShown('\\url{http://a.example/}', proven)).toEqual({
      text: 'http://a.example/',
      how: 'typeset',
      says: '\\url{http://a.example/}',
      mono: true,
      em: 10.2,
    });
    expect(commandShown('\\texttt{\\textsuperscript{a}}', proven).em).toBeUndefined();
    expect(commandShown('\\textsf{Ward}', proven).em).toBeUndefined();
    // What the page cannot set is its LaTeX, as before.
    expect(shown('\\other{}').how).toBe('source');
    expect(shown('\\url{a\\b}').how).toBe('source');
    // Printed by a build: its print, raised where its LaTeX raises it.
    const runs = new Map<string, Run>([
      ['\\textsuperscript{*}', { text: '*', mono: false, em: 0.5 }],
    ]);
    expect(commandShown('\\textsuperscript{*}', runs)).toEqual({
      text: '*',
      how: 'build',
      says: '\\textsuperscript{*}',
      mono: false,
      sup: true,
    });
  });

  test.each(['constructor', 'toString'])('a paper macro named %s expands as defined', (name) => {
    const nameInTex = `\\${name}`;
    const runs = new Map<string, Run>();
    const macros = (definition: string) =>
      mathMacros(
        {
          'main.tex': `\\documentclass{article}\n${definition}\n\\begin{document}\n\\end{document}`,
        },
        'main.tex',
      );
    const argument = `${nameInTex}{tail}`;
    const alias = '\\reportword{tail}';
    const parameterized = macros(
      `\\newcommand{${nameInTex}}[1]{Prefix #1}\n\\newcommand{\\reportword}[1]{${nameInTex}{#1}}`,
    );
    for (const source of [alias, argument])
      expect(commandShown(source, runs, parameterized)).toStrictEqual({
        text: 'Prefix tail',
        how: 'typeset',
        says: source,
        face: {},
      });

    const plain = macros(`\\newcommand{${nameInTex}}{Inferred text}`);
    for (const source of [nameInTex, `${nameInTex}{}`])
      expect(commandShown(source, runs, plain)).toStrictEqual({
        text: 'Inferred text',
        how: 'typeset',
        says: source,
        face: {},
      });

    for (const source of [nameInTex, argument, alias])
      expect(commandShown(source, runs)).toStrictEqual({
        text: source,
        how: 'source',
        says: source,
      });
  });

  test('paper definitions replace built-in command text until the PDF supplies its own', () => {
    const paper = String.raw`\documentclass{article}
\renewcommand{\S}{Section}
\renewcommand{\appendix}{Appendix}
\renewcommand{\LaTeX}{Our formatter}
\renewcommand{\textsf}[1]{#1}
\newcommand{\sectionword}{\S}
\begin{document}
See \sectionword{} and \appendix{} in \LaTeX{}.
\end{document}`;
    const macros = mathMacros({ 'main.tex': paper }, 'main.tex');
    const runs = new Map<string, Run>();
    for (const [source, text] of [
      ['\\S', 'Section'],
      ['\\sectionword{}', 'Section'],
      ['\\appendix{}', 'Appendix'],
      ['\\LaTeX{}', 'Our formatter'],
      ['\\textsf{Words}', 'Words'],
    ]) {
      expect(commandShown(source, runs, macros), source).toMatchObject({ text, how: 'typeset' });
      expect(commandShown(source, runs, macros).face, source).toEqual({});
      const built = new Map([[source, { text: `${text} in print`, mono: false, em: 9 }]]);
      expect(commandShown(source, built, macros), source).toMatchObject({
        text: `${text} in print`,
        how: 'build',
        em: 9,
      });
    }
  });

  test('opaque or unreadable paper overrides do not print the stock command', () => {
    const paper = String.raw`\documentclass{article}
\renewcommand{\S}[1][4]{Section #1}
\renewcommand{\appendix}{\contentsname}
\renewcommand{\textsf}[2][x]{#2}
\newcommand{\sectionword}{\S}
\begin{document}
See \sectionword{} and \appendix{}.
\end{document}`;
    const { macros, opaque } = macroRegistry({ 'main.tex': paper }, 'main.tex');
    const opaqueMacros = new Set(opaque);
    const runs = new Map<string, Run>();
    for (const source of ['\\S', '\\sectionword{}', '\\appendix{}', '\\textsf{Words}'])
      expect(commandShown(source, runs, macros, undefined, false, opaqueMacros), source).toEqual({
        text: source,
        how: 'source',
        says: source,
      });
    const source = '\\textsf{Words}';
    runs.set(source, { text: 'Words', mono: false, em: 3 });
    expect(commandShown(source, runs, macros, undefined, false, opaqueMacros)).toMatchObject({
      text: 'Words',
      how: 'build',
      em: 3,
      face: null,
    });
  });

  test('a paper macro with an optional default stays as its exact source until printed', () => {
    const command = '\\foundryarchiveclassificationid';
    const src = command + '{}';
    const paper = `\\documentclass{article}
\\newcommand{${command}}[1][Q]{#1}
\\begin{document}
Here ${src} ends.
\\end{document}`;
    const { macros, opaque } = macroRegistry({ 'main.tex': paper }, 'main.tex');
    const paragraph = projector(schema)(model(parse(paper))).child(1);
    const atom = paragraph.child(1);
    expect(atom.attrs.src).toBe(src);
    const runs = new Map<string, Run>();
    const kind = commandKind(
      () => runs,
      () => macros,
      undefined,
      () => new Set(opaque),
    );
    expect(kind.draws?.(atom)).toBe(true);
    expect(kind.shown(src, atom)).toEqual({ text: src, how: 'source', says: src });
    runs.set(src, { text: 'Q', mono: false });
    expect(kind.shown(src, atom)).toMatchObject({ text: 'Q', how: 'build' });
  });

  test('inferred roman punctuation is available to Find, while literal text stays literal', () => {
    const runs = new Map<string, Run>();
    const macros = { '\\dashword': 'A--B---C' };
    const roman = '\\href{https://example.org}{A--B}';
    expect(commandShown(roman, runs)).toMatchObject({ text: 'A--B', printedText: 'A–B' });
    expect(commandShown('\\dashword{}', runs, macros)).toMatchObject({
      text: 'A--B---C',
      printedText: 'A–B—C',
    });
    expect(commandShown(roman, runs, macros, undefined, true).printedText).toBeUndefined();
    for (const src of [
      '\\url{A--B}',
      '\\path{A--B}',
      '\\verb|A--B|',
      '\\verb*|A--B|',
      '\\lstinline|A--B|',
      '\\mintinline{python}{A--B}',
      '\\texttt{A--B}',
      '\\texttt{\\dashword{}}',
      '\\href{https://example.org}{\\texttt{A--B}}',
    ]) {
      const shown = commandShown(src, runs, macros);
      expect(shown.text, src).toContain('A--B');
      expect(shown.printedText, src).toBeUndefined();
    }
  });

  test('a whole link label uses the same face for drawing and measurement', () => {
    const plain = '\\href{https://example.org}{Results}';
    const bold = '\\href{https://example.org}{\\textbf{Results}}';
    const control = '\\boldcontrol{Results}';
    const paper = String.raw`\documentclass{article}
\usepackage{hyperref}
\newcommand{\boldcontrol}[1]{\textbf{#1}}
\begin{document}
See ${plain}, ${control} and ${bold}.
\end{document}`;
    const paragraph = projector(schema)(model(parse(paper))).child(1);
    const nodes = [...Array(paragraph.childCount).keys()]
      .map((i) => paragraph.child(i))
      .filter((node) => node.type.name === 'raw_inline');
    expect(nodes.map((node) => node.attrs.src)).toEqual([plain, control, bold]);
    expect(nodes.map((node) => node.marks)).toEqual([[], [], []]);
    const macros = mathMacros({ 'main.tex': paper }, 'main.tex');
    const seen: string[][] = [];
    class Element {
      className = '';
      textContent = '';
      classList = { add: (...names: string[]) => (this.className += ' ' + names.join(' ')) };
      style = { getPropertyValue: () => '' };
      append() {}
      remove() {}
      setAttribute() {}
      replaceChildren(...text: string[]) {
        this.textContent = text.join('');
      }
      getBoundingClientRect() {
        const classes = this.className.split(' ');
        seen.push(classes);
        // A sentinel for the face selected by the width probe.
        return { width: classes.includes('pw-c-bf') ? 70 : 40 };
      }
    }
    vi.stubGlobal('document', {
      createElement: () => new Element(),
      createTextNode: (text: string) => text,
      head: new Element(),
    });
    try {
      const kind = commandKind(
        () => new Map(),
        () => macros,
      );
      const atoms = createAtoms(
        {
          root: new Element() as unknown as HTMLElement,
          nonce: '',
          bridge: {} as AtomEnv['bridge'],
          editable: () => false,
          source: () => -1,
          version: () => 0,
          resize: () => {},
          colW: 220,
        },
        [kind],
      );
      try {
        const draw = atoms.sharedNodeViews.raw_inline;
        for (const node of nodes) {
          const src = node.attrs.src;
          const bold = src !== plain;
          expect(kind.shown(src, node), src).toMatchObject({ text: 'Results', how: 'typeset' });
          const dom = draw(node, {} as Parameters<typeof draw>[1], () => 0)?.dom as HTMLElement;
          expect(dom.textContent, src).toBe('Results');
          expect(dom.className.split(' ').includes('pw-c-bf'), src).toBe(bold);
          expect(atoms.sharedWidths.raw_inline(node), src).toBe(bold ? 70 : 40);
          expect(seen.at(-1)?.includes('pw-c-bf'), src).toBe(bold);
        }
      } finally {
        atoms.destroy();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('link labels keep literal spaces and lift, and defer a mixed face to the build', () => {
    const href = (label: string) => '\\href{https://example.org}{' + label + '}';
    const runs = new Map<string, Run>();
    const shown = (label: string) => commandShown(href(label), runs);
    expect(shown('\\verb|p  q|')).toMatchObject({
      text: 'p  q',
      preserveSpaces: true,
      mono: true,
    });
    expect(shown('\\texttt{A--B}')).toMatchObject({
      text: 'A--B',
      mono: true,
      face: { family: 'mono' },
    });
    expect(shown('\\textsuperscript{\\textbf{2}}')).toMatchObject({
      text: '2',
      sup: true,
      face: { weight: 'bold' },
    });
    const mixed = 'The \\textbf{results}';
    expect(shown(mixed).how).toBe('source');
    runs.set(href(mixed), { text: 'The results', mono: false, em: 4.2 });
    expect(shown(mixed)).toMatchObject({ text: 'The results', how: 'build', em: 4.2 });
  });

  test('URL commands with whitespace need PDF evidence of how their spaces were set', () => {
    const runs = new Map([['\\verb|sample|', { text: 'sample', mono: true, em: 3.6 }]]);
    for (const name of ['url', 'nolinkurl', 'path']) {
      for (const whitespace of [' ', '\t', '\n']) {
        const src = `\\${name}{http://a.example/a${whitespace}b}`;
        expect(commandShown(src, runs), src).toEqual({ text: src, how: 'source', says: src });
      }
    }
    const src = '\\url{http://a.example/a b}';
    for (const text of ['http://a.example/ab', 'http://a.example/a b']) {
      const proven = { text, mono: true, em: text.length * 0.6 };
      expect(commandShown(src, new Map([[src, proven]]))).toEqual({
        ...proven,
        how: 'build',
        says: src,
      });
    }
  });

  test("a paper's macro that stands for a citation is drawn as that citation", () => {
    const macros = { '\\yrcite': '\\citeyearpar{#1}', '\\cite': '\\citep{#1}' };
    const cite = (src: string, target: string) =>
      citeShown(
        src,
        new Map(),
        NONE,
        (s) => (s === '\\yrcite{roe21}' ? '(2021)' : undefined),
        target,
      );
    expect(commandShown('\\yrcite{roe21}', new Map(), macros, cite)).toEqual({
      text: '(2021)',
      how: 'build',
      says: '\\yrcite{roe21}',
      citation: true,
    });
    expect(commandShown('\\yrcite{new1}', new Map(), macros, cite)).toMatchObject({
      text: '…',
      how: 'pending',
      says: '\\yrcite{new1}',
    });
  });

  test('the command kind: one command by itself replaces one', () => {
    const k = commandKind(() => runs);
    expect(k.accepts('\\method{}')).toBe(true);
    expect(k.accepts('\\lstinline|q.len|')).toBe(true);
    expect(k.accepts('\\LaTeX')).toBe(true);
    expect(k.accepts('\\method{} and more')).toBe(false);
    expect(k.accepts('\\method{}\\method{}')).toBe(false);
    expect(k.accepts('\\method{')).toBe(false);
    expect(k.accepts('\\cite{a}')).toBe(false);
    expect(k.accepts('$x$')).toBe(false);
    expect(k.accepts('words')).toBe(false);
    expect(k.accepts('\\noindent')).toBe(false);
    expect(k.accepts('% a note')).toBe(false);
  });

  test('which raw atoms the kind draws: control words, not comments, groups or footnotes', () => {
    const atom = (src: string) => ({ type: { name: 'raw_inline' }, attrs: { src } }) as never;
    expect(isCommandNode(atom('\\method{}'))).toBe(true);
    expect(isCommandNode(atom('% TODO'))).toBe(false);
    expect(isCommandNode(atom('{\\small x}'))).toBe(false);
    expect(isCommandNode(atom('\\footnote{x}'))).toBe(false);
    expect(isCommandNode({ type: { name: 'cite' }, attrs: { src: '\\cite{a}' } } as never)).toBe(
      false,
    );
  });

  test('the feed keeps what a build printed for commands, and the face', async () => {
    const r = rig();
    answers.push(new Map([['\\method{}', run('Weave')]]));
    r.hear(heard('b1'));
    await settled();
    answers.push(new Map([['\\method{}', run('Weave', true)]]));
    r.hear(heard('b2'));
    await settled();
    // The same characters in another face is a change: the node is drawn and measured again.
    expect(r.differed).toEqual([true, true]);
    expect([...r.feed.runs()]).toEqual([['\\method{}', { text: 'Weave', mono: true }]]);
    expect([...r.feed.get()]).toEqual([['\\method{}', 'Weave']]);
  });
});

// ---------------------------------------------------------------- The feed, under every order
const build = (id: string, over: Partial<Build> = {}) =>
  ({ id, status: 'succeeded', hasPdf: true, stale: false, ...over }) as Build;
const heard = (id: string | null): Heard => ({
  url: '/projects/p/builds',
  latest: id ? build(id) : null,
  lastGood: id ? build(id) : null,
});
// A map with one exact block: the feed only reads it through printed.ts, tested there.
const MAP = { v: 1, revision: 'r', blocks: [], pages: [] } as unknown as LineMap;

function rig(over: Partial<FeedDeps> = {}, here: () => Here<unknown>[] = () => []) {
  const asked: string[] = [];
  const told: string[] = [];
  const differed: boolean[] = [];
  const tasks: { fn: () => void; ms: number }[] = [];
  let tell: (h: Heard | null) => void = () => {};
  let clock = 0;
  const deps: FeedDeps = {
    fetch: async (url) => {
      asked.push(url);
      return { status: 200, json: async () => MAP };
    },
    pages: async () => [],
    later: (fn, ms) => {
      const t = { fn, ms };
      tasks.push(t);
      return () => void tasks.splice(tasks.indexOf(t), 1);
    },
    now: () => clock,
    ...over,
  };
  const feed = printedFeed(
    {
      here,
      file: () => 'main.tex',
      told: (b, differs) => {
        told.push(b);
        differed.push(differs);
      },
      builds: (t) => {
        tell = t;
        return () => {};
      },
    },
    deps,
  );
  return {
    feed,
    asked,
    told,
    differed,
    tasks,
    hear: (h: Heard | null) => tell(h),
    tick: (ms: number) => void (clock += ms),
  };
}
const settled = () => new Promise((r) => setTimeout(r, 0));

describe('the feed', () => {
  test('the feed replaces citation readings and keeps the last reading of other commands', async () => {
    const r = rig();
    answers.push(new Map([['\\cite{k}', run('[1]')]]));
    r.hear(heard('b1'));
    await settled();
    answers.push(new Map([['\\cite{k}', run('[1]')]]));
    r.hear(heard('b2'));
    await settled();
    answers.push(new Map([['\\ref{a}', run('2')]]));
    r.hear(heard('b3'));
    await settled();
    expect([...r.feed.get()]).toEqual([['\\ref{a}', '2']]);
    answers.push(new Map([['\\cite{k}', run('[3]')]]));
    r.hear(heard('b4'));
    await settled();
    expect(r.differed).toEqual([true, false, true, true]);
    expect([...r.feed.get()]).toEqual([
      ['\\ref{a}', '2'],
      ['\\cite{k}', '[3]'],
    ]);
  });

  // PRINTED-INLINE: a citation written since the last build was its key until a build had seen it.
  test("a citation no build printed where it stands: by the latest build's labels, drawn again when they change", async () => {
    const cites = {
      k: { number: '1', year: '1984', short: 'Knuth' },
      l: { number: '2', year: '2014', short: 'Larson' },
    };
    let map: unknown = { ...MAP, cites };
    let status = 200;
    const text = 'See \\citet{l}.';
    const here = [
      { node: {}, text, start: 0, pieces: [{ k: 'atom', type: 'cite', s: 4, e: 13 }] },
    ] as unknown as Here<unknown>[];
    const r = rig({ fetch: async () => ({ status, json: async () => map }) }, () => here);
    const proves = () => answers.push(new Map([['\\citet{k}', run('Knuth (1984)')]]));
    proves();
    r.hear(heard('b1'));
    await settled();
    expect(r.feed.cite('\\citet{l}')).toBe('Larson (2014)');
    expect(r.feed.cite('\\citet{z}')).toBeUndefined();
    // The same print and the same labels: nothing to draw again.
    proves();
    r.hear(heard('b2'));
    await settled();
    expect(r.differed).toEqual([true, false]);
    // Another year for the key: drawn again, though nothing printed changed.
    map = { ...MAP, cites: { ...cites, l: { ...cites.l, year: '2015' } } };
    proves();
    r.hear(heard('b3'));
    await settled();
    expect(r.feed.cite('\\citet{l}')).toBe('Larson (2015)');
    expect(r.differed).toEqual([true, false, true]);
    // Keep build C's print while a later build fails or its map is pending.
    r.hear({ ...heard('b3'), latest: build('failed', { status: 'failed' }) });
    expect(r.feed.cite('\\citet{l}')).toBe('Larson (2015)');
    status = 202;
    r.hear(heard('b4'));
    await settled();
    expect(r.feed.cite('\\citet{l}')).toBe('Larson (2015)');
    expect(r.told).toEqual(['b1', 'b2', 'b3']);

    // The valid replacement has a direct reading but no labels to support predictions.
    status = 200;
    map = MAP;
    proves();
    r.tasks.shift()!.fn();
    await settled();
    expect(r.feed.cite('\\citet{l}')).toBeUndefined();
    expect(r.feed.get().get('\\citet{k}')).toBe('Knuth (1984)');
    expect(r.differed).toEqual([true, false, true, true]);
  });

  test('a terminal missing map clears both kinds of citation evidence but keeps the reference', async () => {
    const direct = '\\citet{k}';
    const inferred = '\\citet{l}';
    const ref = '\\ref{a}';
    const map = {
      ...MAP,
      cites: {
        k: { number: '1', year: '1984', short: 'Knuth' },
        l: { number: '2', year: '2014', short: 'Larson' },
      },
    };
    let status = 200;
    const r = rig({ fetch: async () => ({ status, json: async () => map }) });
    const shown = (src: string) => citeShown(src, r.feed.get(), NONE, r.feed.cite);
    answers.push(
      new Map([
        [direct, run('Knuth (1984)')],
        [ref, run('2')],
      ]),
    );
    r.hear(heard('a'));
    await settled();
    const readings = () => [shown(direct).text, shown(inferred).text, r.feed.get().get(ref)];
    expect(readings()).toEqual(['Knuth (1984)', 'Larson (2014)', '2']);
    expect(r.feed.runs().has(inferred)).toBe(false);

    r.hear({ ...heard('a'), latest: build('failed', { status: 'failed' }) });
    await settled();
    expect(readings()).toEqual(['Knuth (1984)', 'Larson (2014)', '2']);
    status = 202;
    r.hear(heard('b'));
    await settled();
    expect(readings()).toEqual(['Knuth (1984)', 'Larson (2014)', '2']);
    expect(r.told).toEqual(['a']);

    status = 404;
    r.tasks.shift()!.fn();
    await settled();
    expect([...r.feed.runs()]).toEqual([[ref, run('2')]]);
    expect([...r.feed.get()]).toEqual([[ref, '2']]);
    expect(r.feed.cite(inferred)).toBeUndefined();
    expect(shown(direct)).toMatchObject({ how: 'pending', text: '…' });
    expect(shown(inferred)).toMatchObject({ how: 'pending', text: '…' });
    expect(r.told).toEqual(['a', 'b']);
    expect(r.differed).toEqual([true, true]);
    expect(r.tasks).toEqual([]);
  });

  test.each([
    { failure: 'HTTP 503', status: 503, error: null },
    { failure: 'an interrupted body', status: 200, error: new TypeError('Body interrupted') },
    { failure: 'truncated JSON', status: 200, error: new SyntaxError('Unexpected end of JSON') },
  ])('the same build replaces citation labels after $failure', async ({ status, error }) => {
    const inferred = '\\citet{l}';
    const here: Here<unknown>[] = [
      {
        node: {},
        text: inferred,
        start: 0,
        pieces: [{ k: 'atom', type: 'cite', s: 0, e: inferred.length, marks: [] }],
      },
    ];
    const reading = (year: string) => ({
      status: 200,
      json: async () => ({
        ...MAP,
        cites: {
          k: { number: '1', year: '1984', short: 'Knuth' },
          l: { number: '2', year, short: 'Larson' },
        },
      }),
    });
    let response = reading('2014');
    const r = rig({ fetch: async () => response }, () => here);
    const proves = () => answers.push(new Map([['\\citet{k}', run('Knuth (1984)')]]));
    proves();
    r.hear(heard('b1'));
    await settled();
    expect(r.feed.cite(inferred)).toBe('Larson (2014)');

    response = {
      status,
      json: async () => {
        throw error ?? new Error('Unexpected read of the 503 body');
      },
    };
    r.hear(heard('b2'));
    await settled();
    expect(r.feed.cite(inferred)).toBe('Larson (2014)');
    expect(r.told).toEqual(['b1']);
    expect(r.tasks).toHaveLength(1);

    response = reading('2015');
    proves();
    r.tasks.shift()!.fn();
    await settled();
    expect(r.feed.cite(inferred)).toBe('Larson (2015)');
    expect(r.told).toEqual(['b1', 'b2']);
    expect(r.differed).toEqual([true, true]);
    expect(r.tasks).toEqual([]);
  });

  test('asks a build with a PDF once, and says when it has what it printed', async () => {
    const r = rig();
    r.hear(heard('b1'));
    r.hear(heard('b1'));
    await settled();
    expect(r.asked).toEqual(['/projects/p/builds/b1/lines']);
    expect(r.told).toEqual(['b1']);
    r.hear(heard('b1'));
    await settled();
    expect(r.asked).toHaveLength(1);
    r.hear(heard('b2'));
    await settled();
    expect(r.told).toEqual(['b1', 'b2']);
  });

  test('a build with no PDF, or a failed one, is not asked about', async () => {
    const r = rig();
    r.hear({
      url: '/projects/p/builds',
      latest: build('b3', { status: 'failed' }),
      lastGood: null,
    });
    r.hear({
      url: '/projects/p/builds',
      latest: build('b4'),
      lastGood: build('b4', { hasPdf: false }),
    });
    r.hear(null);
    await settled();
    expect(r.asked).toEqual([]);
  });

  test('a map not made yet (202) is asked for again, until it is made or the server says there is none', async () => {
    let status = 202;
    const r = rig({
      fetch: async (url) => {
        r.asked.push(url);
        return { status, json: async () => MAP };
      },
    });
    r.hear(heard('b1'));
    await settled();
    expect(r.tasks.map((t) => t.ms)).toEqual([250]);
    r.tasks.shift()!.fn();
    await settled();
    expect(r.asked).toHaveLength(2);
    expect(r.told).toEqual([]);
    status = 200;
    r.tasks.shift()!.fn();
    await settled();
    expect(r.told).toEqual(['b1']);

    // WORKER-MISSING: made more than a minute late (the worker was not running). It was given up
    // on after a minute, and the keys stood in until a reload; now it is asked for further and
    // further apart, never more than 10 s, until it comes.
    status = 202;
    r.hear(heard('b2'));
    await settled();
    r.tick(60_000 + 1);
    const gaps: number[] = [];
    for (let i = 0; i < 30; i++) {
      const t = r.tasks.shift()!;
      r.tick(t.ms);
      t.fn();
      await settled();
      expect(r.told).toEqual(['b1']);
      expect(r.tasks).toHaveLength(1);
      gaps.push(r.tasks[0]!.ms);
    }
    expect(gaps.every((ms, i) => ms <= 10_000 && (i === 0 || ms >= gaps[i - 1]!))).toBe(true);
    expect(gaps.at(-1)).toBe(10_000);
    status = 200;
    r.tasks.shift()!.fn();
    await settled();
    expect(r.told).toEqual(['b1', 'b2']);
    expect(r.tasks).toEqual([]);

    // None to come (its map failed or was skipped: 404): the keys stand in, and nothing more is
    // asked.
    status = 202;
    r.hear(heard('b3'));
    await settled();
    r.tick(5 * 60_000);
    r.tasks.shift()!.fn();
    await settled();
    expect(r.told).toEqual(['b1', 'b2']);
    status = 404;
    r.tasks.shift()!.fn();
    await settled();
    expect(r.told).toEqual(['b1', 'b2', 'b3']);
    expect(r.tasks).toEqual([]);
  });

  test('what goes wrong in reading a build leaves the page as it is, and says so', async () => {
    const r = rig({
      fetch: async () => ({ status: 200, json: async () => Promise.reject(new Error('x')) }),
    });
    r.hear(heard('b1'));
    await settled();
    expect(r.told).toEqual(['b1']);
    expect(r.feed.get().size).toBe(0);
  });

  test('stopped, it says nothing more', async () => {
    const r = rig();
    r.hear(heard('b1'));
    r.feed.stop();
    await settled();
    expect(r.told).toEqual([]);
  });
});

// G1-F23 breaks again only the blocks whose atoms a build changed; G1-F18 sets a block on TeX's
// lines or its own depending also on whether its atoms are drawn as the PDF printed them.
describe('which atoms a build changed, for the blocks that hold them', () => {
  test('another width, or drawn as printed where it was drawn by its key: broken again', () => {
    const again = drawnAgain();
    const mark = {};
    expect(again(mark, 6, () => true)).toBe(true);
    // The next build says the same: nothing to break.
    expect(again(mark, 6, () => true)).toBe(false);
    // A footnote's mark counted "1" and printed "1": as wide, no longer drawn by its key.
    expect(again(mark, 6, () => false)).toBe(true);
    expect(again(mark, 6, () => false)).toBe(false);
    expect(again(mark, 7, () => false)).toBe(true);
    // Each atom on its own, and one with no width is always broken again.
    expect(again({}, 7, () => false)).toBe(true);
    expect(again(mark, undefined, () => false)).toBe(true);
  });
});
