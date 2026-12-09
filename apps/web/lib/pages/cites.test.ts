// Pages, citations and references (P26): what each shows (the build's print, else the key, muted),
// which command text may replace one, and how the feed asks each build what it printed.
import type { LineMap } from '@paperweave/latex';
import { describe, expect, test, vi } from 'vitest';
import type { Bibliography } from '../bibliography';
import type { Numbers } from '../numbers';
import { drawnAgain } from './features/cites';
import { citeKeys, citeShown } from './nodes/cite';
import { oneCommand } from './nodes/command';
import { commandKind, commandShown, isCommandNode } from './nodes/rawcmd';
import { refKeys, refShown } from './nodes/ref';
import { type FeedDeps, printedFeed } from './printedfeed';

// What a build printed is read in printed.ts, tested there; the feed is tested on what it does
// with the answers: which builds it asks about, when it says it has them, and what it keeps.
const answers: Map<string, Run>[] = [];
vi.mock('./printed', async (actual) => ({
  ...(await actual<typeof import('./printed')>()),
  pagesNeeded: () => new Set([1]),
  printedRuns: () => answers.shift() ?? new Map(),
}));
import type { Run } from './printed';
const run = (text: string, mono = false): Run => ({ text, mono });
import type { Heard } from './settle';
import type { Build } from '@paperweave/server';

const NONE: Bibliography = { entries: {}, known: false };
const BIB: Bibliography = { entries: { knuth84: 'Knuth 1984. The TeXbook' }, known: true };
const NO_NUMBERS: Numbers = { labels: {}, known: false, stale: false };
const NUMBERS: Numbers = {
  labels: { 'sec:a': { number: '2', page: '3' }, 'eq:1': { number: '1', page: '2' } },
  known: true,
  stale: false,
};

describe('citations', () => {
  test('the keys are those of the last brace group', () => {
    expect(citeKeys('\\cite{a, b}')).toEqual(['a', 'b']);
    expect(citeKeys('\\citep[see][p.~3]{knuth84}')).toEqual(['knuth84']);
    expect(citeKeys('\\cite')).toEqual([]);
  });

  test('before a build, the key; after one, what it printed', () => {
    expect(citeShown('\\cite{a,b}', new Map(), NONE)).toEqual({
      text: 'a, b',
      how: 'key',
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
    // One that is there, or only some of them: the keys stand in.
    expect(citeShown('\\cite{knuth84}', new Map(), BIB).how).toBe('key');
    expect(citeShown('\\cite{knuth84,nobody}', new Map(), BIB).how).toBe('key');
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
    // Before a build, its LaTeX stands in, as for any command.
    expect(commandShown('\\LaTeX', new Map()).how).toBe('source');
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

function rig(over: Partial<FeedDeps> = {}) {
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
      here: () => [],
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
  test('what builds printed is kept, a later build over an earlier one; it says when that changed', async () => {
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
    answers.push(new Map([['\\cite{k}', run('[3]')]]));
    r.hear(heard('b4'));
    await settled();
    // The first build said something new; the second said the same; the third added a command and
    // kept the first's; the fourth changed what the first one printed.
    expect(r.differed).toEqual([true, false, true, true]);
    expect([...r.feed.get()]).toEqual([
      ['\\cite{k}', '[3]'],
      ['\\ref{a}', '2'],
    ]);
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
