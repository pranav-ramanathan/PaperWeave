import { describe, expect, test } from 'vitest';
import {
  badness,
  breakParagraph,
  breaksAtOffsets,
  type BreakParams,
  type BreakPolicy,
  type BreakResult,
} from './breaker.ts';
import { looks, paragraphs } from './fixtures/index.ts';
import cmr9 from './fixtures/metrics/cmr9.json';
import cmr10 from './fixtures/metrics/cmr10.json';
import cmti10 from './fixtures/metrics/cmti10.json';
import ptmr7t from './fixtures/metrics/ptmr7t.json';
import ptmri7t from './fixtures/metrics/ptmri7t.json';
import { hyphenateEnglish } from './hyphenate.ts';
import {
  NONFRENCH_SPACING,
  paragraphItems,
  sfcodesFor,
  spaceFactor,
  type ItemOptions,
  type WordInput,
} from './items.ts';
import { type FontRef, type FontTable, TableMetrics } from './metrics.ts';
import { INF_PENALTY, type Item, type ParagraphTruth } from './types.ts';

const metrics = new TableMetrics([ptmr7t, ptmri7t, cmr9, cmr10] as unknown as FontTable[]);

// ---------------------------------------------------------------- the probe's paragraph sets

// What the prelude printed for each paper (the probe's params.sh, `probe/build/*/params.txt`).
const PRELUDE = {
  'lind-jepa':
    'tolerance=9999, pretolerance=100, hyphenpenalty=50, exhyphenpenalty=50, linepenalty=10, adjdemerits=10000, doublehyphendemerits=10000, finalhyphendemerits=5000, emergencystretch=30.00005pt, lefthyphenmin=2, righthyphenmin=3, clubpenalty=150, widowpenalty=150, hsize=237.13594pt, space=2.5pt, stretch=1.49998pt, shrink=0.59998pt, xheight=4.49998pt, quad=10.0pt, extraspace=0.59998pt, font=ptmr7t, hyphenwidth=3.32996pt, sfcode=3000',
  'copied-perturbed':
    'tolerance=200, pretolerance=100, hyphenpenalty=50, exhyphenpenalty=50, linepenalty=10, adjdemerits=10000, doublehyphendemerits=10000, finalhyphendemerits=5000, emergencystretch=0.0pt, lefthyphenmin=2, righthyphenmin=3, clubpenalty=10000, widowpenalty=10000, hsize=506.295pt, space=3.08331pt, stretch=1.54166pt, shrink=1.02777pt, xheight=3.87498pt, quad=9.24994pt, extraspace=1.02777pt, font=cmr9, hyphenwidth=3.08331pt, sfcode=1006',
  'ieee-typed':
    'tolerance=9999, pretolerance=100, hyphenpenalty=750, exhyphenpenalty=50, linepenalty=10, adjdemerits=10000, doublehyphendemerits=10000, finalhyphendemerits=5000, emergencystretch=30.0pt, lefthyphenmin=2, righthyphenmin=3, clubpenalty=1000, widowpenalty=1000, hsize=252.0pt, space=3.50006pt, stretch=1.49994pt, shrink=1.2001pt, xheight=4.49998pt, quad=10.0pt, extraspace=0.59998pt, font=ptmr7t, hyphenwidth=3.32996pt, sfcode=1000',
} as const;
type Paper = keyof typeof PRELUDE;

const parsePrelude = (line: string): Record<string, number | string> =>
  Object.fromEntries(
    line.split(',').map((kv) => {
      const [k, v] = kv.trim().split('=') as [string, string];
      return [k, /^-?[\d.]+(pt)?$/.test(v) ? parseFloat(v) : v];
    }),
  );

// The PDF's font names, as the .tfm TeX used (the body font's family, same encoding).
const FONT: Record<string, string> = {
  'NimbusRomNo9L-Regu': 'ptmr7t',
  'NimbusRomNo9L-ReguItal': 'ptmri7t',
  CMR9: 'cmr9',
};

type Setup = {
  width: number;
  params: BreakParams;
  options: Omit<ItemOptions, 'indent'>;
  font: (pdf: string) => FontRef;
};

function setup(paper: Paper): Setup {
  const P = parsePrelude(PRELUDE[paper]) as Record<string, number> & { font: string };
  // TeX's \hsize, unless the PDF shows another column (acmart turns two-column after
  // \begin{document}, where the prelude prints): then the PDF's, in TeX points.
  const column = looks[paper].look.columns[0]!.width * (72.27 / 72);
  const width = Math.abs(P.hsize - column) < 1 ? P.hsize : column;
  const size = P.quad === 10 ? 10 : 9; // ptmr7t at 10 pt (quad), cmr9 at its design size
  return {
    width,
    params: {
      tolerance: P.tolerance,
      pretolerance: P.pretolerance,
      linepenalty: P.linepenalty,
      adjdemerits: P.adjdemerits,
      doublehyphendemerits: P.doublehyphendemerits,
      finalhyphendemerits: P.finalhyphendemerits,
      emergencystretch: P.emergencystretch,
    },
    options: {
      metrics,
      hyphenate: hyphenateEnglish,
      hyphenpenalty: P.hyphenpenalty,
      exhyphenpenalty: P.exhyphenpenalty,
      lefthyphenmin: P.lefthyphenmin,
      righthyphenmin: P.righthyphenmin,
      sfcodes: sfcodesFor(P.sfcode),
      body: { name: P.font, size },
      bodySpace: { width: P.space, stretch: P.stretch, shrink: P.shrink, extra: P.extraspace },
    },
    font: (pdf) => ({ name: FONT[pdf] ?? pdf.toLowerCase(), size }),
  };
}

/**
 * A paragraph read from the PDF as the words the source would give, with source offsets as if
 * the words were joined by single spaces. Ties are guessed as the probe guessed them: before a
 * citation `[12]` and after `Fig.`, `Tab.` and the like (the PDF's text has no `~`).
 */
function wordsOf(para: ParagraphTruth, font: Setup['font']): WordInput[] {
  let at = 0;
  return para.words.map((w, i) => {
    // A word TeX hyphenated came back in two runs: one again if the font is the same.
    const runs: { text: string; font: FontRef }[] = [];
    for (const r of w.runs) {
      const last = runs.at(-1);
      if (last && last.font.name === font(r.f).name) last.text += r.t;
      else runs.push({ text: r.t, font: font(r.f) });
    }
    const text = runs.map((r) => r.text).join('');
    const next = para.words[i + 1]?.runs[0]?.t ?? '';
    const tie = /^\[\d/.test(next) || /^(Fig|Tab|Eq|Sec|Alg|Thm|Lem)\w*\.?$/.test(text);
    const word = { runs, from: at, to: at + text.length, tie };
    at += text.length + 1;
    return word;
  });
}

/** Lines as the truth spells them: `[first word of the next line, ends in a hyphen]`. */
function asTruth(words: WordInput[], items: Item[], r: BreakResult): [number, boolean][] {
  const wordAt = (offset: number) => words.findIndex((w) => offset >= w.from! && offset < w.to!);
  return r.lines.slice(0, -1).map((line) => {
    const it = items[line.end]!;
    if (it.kind === 'penalty') return [wordAt(line.to! - 1), true];
    return [wordAt(line.to! - 1) + 1, false];
  });
}

const skip = (para: ParagraphTruth) =>
  // Run-in headings (bold): their glue is not a word space. The probe left them out too.
  para.words.some((w) => w.runs.some((r) => /Medi/.test(r.f)));

type Agreement = {
  paragraphs: number;
  identical: number;
  breaks: number;
  breaksSame: number;
  passes: Record<string, number>;
  misses: string[];
};

function agreement(paper: Paper, policy: BreakPolicy): Agreement {
  const S = setup(paper);
  const out: Agreement = {
    paragraphs: 0,
    identical: 0,
    breaks: 0,
    breaksSame: 0,
    passes: {},
    misses: [],
  };
  paragraphs[paper].forEach((para, n) => {
    if (skip(para)) return;
    const words = wordsOf(para, S.font);
    const items = paragraphItems(words, { ...S.options, indent: para.indent * (72.27 / 72) });
    const r = breakParagraph(items, S.width, { policy, params: S.params });
    const got = asTruth(words, items, r);
    const want = para.breaks;
    const same = (a: [number, boolean], b: [number, boolean]) => a[0] === b[0] && a[1] === b[1];
    const hit = want.filter((w) => got.some((g) => same(g, w))).length;
    out.paragraphs++;
    out.breaks += want.length;
    out.breaksSame += hit;
    out.passes[r.pass] = (out.passes[r.pass] ?? 0) + 1;
    if (got.length === want.length && hit === want.length) out.identical++;
    else
      out.misses.push(
        `#${n} p.${para.page}: TeX ${JSON.stringify(want)} ours ${JSON.stringify(got)}`,
      );
  });
  return out;
}

// The probe's figures (probe/README.md section 4): Knuth–Plass in `probe/kp.mjs` before and after
// its kerning fix, and Chromium's greedy breaking offered TeX's hyphenation points.
const PROBE: Record<Paper, { name: string; before: string; after: string; chromium: string }> = {
  'lind-jepa': {
    name: 'CVPR style (lind-jepa)',
    before: '24/26 · 115/132',
    after: '24/26 · 115/132',
    chromium: '8/27 (30%) · 53%',
  },
  'copied-perturbed': {
    name: 'acmart (copied-perturbed)',
    before: '26/45 · 100/159',
    after: '28/45 · 106/159',
    chromium: '22/45 (49%) · 62%',
  },
  'ieee-typed': {
    name: 'IEEEtran (ieee-typed)',
    before: '3/3 · 6/6',
    after: '3/3 · 6/6',
    chromium: '2/3',
  },
};

describe('agreement with TeX on the probe paragraph sets', () => {
  const results = {} as Record<Paper, Record<BreakPolicy, Agreement>>;
  for (const paper of Object.keys(PRELUDE) as Paper[])
    results[paper] = { tex: agreement(paper, 'tex'), 'first-fit': agreement(paper, 'first-fit') };

  test('report: both policies beside the probe figures', () => {
    const pct = (a: number, b: number) => `${Math.round((100 * a) / b)}%`;
    const rows = (Object.keys(PRELUDE) as Paper[]).map((paper) => {
      const t = results[paper].tex;
      const f = results[paper]['first-fit'];
      return [
        PROBE[paper].name,
        `${t.identical}/${t.paragraphs} (${pct(t.identical, t.paragraphs)}) · ${t.breaksSame}/${t.breaks} line ends (${pct(t.breaksSame, t.breaks)})`,
        `${f.identical}/${f.paragraphs} (${pct(f.identical, f.paragraphs)}) · ${pct(f.breaksSame, f.breaks)}`,
        PROBE[paper].before,
        PROBE[paper].after,
        PROBE[paper].chromium,
        JSON.stringify(t.passes),
      ].join(' | ');
    });
    console.log(
      [
        'paper | tex (this breaker) | first-fit (this breaker) | probe kp.mjs before kern fix | probe kp.mjs after kern fix | Chromium greedy + TeX hyphens (probe) | tex passes used',
        ...rows,
        ...(Object.keys(PRELUDE) as Paper[]).flatMap((p) =>
          results[p].tex.misses.map((m) => `tex miss, ${p} ${m}`),
        ),
      ].join('\n'),
    );
    expect(rows).toHaveLength(3);
  });

  test('CVPR style: at least 24 of 26 paragraphs identical', () => {
    const r = results['lind-jepa'].tex;
    expect(r.paragraphs).toBe(26);
    expect(r.identical).toBeGreaterThanOrEqual(24);
  });

  test('IEEEtran: 3 of 3 identical', () => {
    const r = results['ieee-typed'].tex;
    expect(r.paragraphs).toBe(3);
    expect(r.identical).toBe(3);
  });

  // acmart loads microtype (font expansion, margin kerning), which is not modelled until P48;
  // the figure moves by a paragraph or two with any small change and is held, not targeted.
  test('acmart: at least 27 of 45 identical (microtype not modelled)', () => {
    const r = results['copied-perturbed'].tex;
    expect(r.paragraphs).toBe(45);
    expect(r.identical).toBeGreaterThanOrEqual(27);
  });

  test('tex beats first-fit on every set', () => {
    for (const paper of Object.keys(PRELUDE) as Paper[])
      expect(results[paper].tex.breaksSame).toBeGreaterThan(results[paper]['first-fit'].breaksSame);
  });
});

// ---------------------------------------------------------------- frozen lines

describe('frozen lines above the caret', () => {
  const paper: Paper = 'lind-jepa';
  const S = setup(paper);
  const build = (words: WordInput[], indent: number) =>
    paragraphItems(words, { ...S.options, indent: indent * (72.27 / 72) });
  const insert = (words: WordInput[], at: number, text: string): WordInput[] => {
    // Type a word before word `at`: later offsets move on by its length and a space.
    const shift = text.length + 1;
    const from = words[at]!.from!;
    const added: WordInput = {
      runs: [{ text, font: S.font('NimbusRomNo9L-Regu') }],
      from,
      to: from + text.length,
    };
    const moved = words.map((w, i) =>
      i < at ? w : { ...w, from: w.from! + shift, to: w.to! + shift },
    );
    return [...moved.slice(0, at), added, ...moved.slice(at)];
  };

  // Every paragraph of four lines or more, the caret on each line from the second, typing a
  // long word at the start of that line: once frozen, once not.
  const cases: { para: number; caretLine: number }[] = [];
  paragraphs[paper].forEach((p, i) => {
    if (!skip(p) && p.lines >= 4)
      for (let k = 1; k < p.lines - 1; k++) cases.push({ para: i, caretLine: k });
  });

  const run = (frozen: boolean) =>
    cases.map(({ para, caretLine }) => {
      const p = paragraphs[paper][para]!;
      const words = wordsOf(p, S.font);
      const items = build(words, p.indent);
      const before = breakParagraph(items, S.width, { params: S.params });
      const line = before.lines[caretLine]!;
      // The caret's word: the first box of its line.
      const firstBox = items.slice(line.start).find((it) => it.kind === 'box')!;
      // (A line that starts inside a hyphenated word: type after that word instead.)
      let at = words.findIndex((w) => firstBox.from! >= w.from! && firstBox.from! < w.to!);
      if (words[at]!.from !== firstBox.from) at++;
      const edited = insert(words, at, 'reconsideration');
      const items2 = build(edited, p.indent);
      const ends = before.lines.slice(0, caretLine).map((l) => l.to!);
      const after = breakParagraph(items2, S.width, {
        params: S.params,
        frozen: frozen ? breaksAtOffsets(items2, ends) : undefined,
      });
      const kept = after.lines.slice(0, caretLine).map((l) => l.to);
      return {
        same: JSON.stringify(kept) === JSON.stringify(ends),
        frozen: after.frozen,
        caretLine,
      };
    });

  test('with frozen lines, no line above the caret changes', () => {
    const r = run(true);
    expect(r.length).toBeGreaterThan(50);
    for (const c of r) {
      expect(c.frozen).toBe(c.caretLine);
      expect(c.same).toBe(true);
    }
  });

  test('without them, total-fit does move lines above the caret (so freezing is needed)', () => {
    const moved = run(false).filter((c) => !c.same).length;
    console.log(`unfrozen: ${moved} of ${cases.length} edits moved a line above the caret`);
    expect(moved).toBeGreaterThan(0);
  });

  test('first-fit keeps frozen lines too, and a bad frozen break ends the frozen run', () => {
    const p = paragraphs[paper][0]!;
    const items = build(wordsOf(p, S.font), p.indent);
    const all = breakParagraph(items, S.width, { params: S.params });
    const ends = all.lines.slice(0, 3).map((l) => l.end);
    const ff = breakParagraph(items, S.width, { policy: 'first-fit', frozen: ends });
    expect(ff.frozen).toBe(3);
    expect(ff.lines.slice(0, 3).map((l) => l.end)).toEqual(ends);
    // A break inside a box is not a break: only the lines before it are kept.
    const bad = breakParagraph(items, S.width, {
      params: S.params,
      frozen: [ends[0]!, ends[1]! - 1],
    });
    expect(bad.frozen).toBe(1);
  });
});

// ---------------------------------------------------------------- the Pages lines paper

// The first paragraph of `tests/e2e/pages.spec.ts`'s `article(3)` (its source line 6, the first
// after `\section{Part 1}`, so not indented), as pdfLaTeX broke it: `\documentclass[11pt]{article}`,
// cmr10 at 10.95pt, `\hsize` 360pt, LaTeX's parameters, US English patterns. TeX's own record, from
// `\tracingparagraphs=1` in a build of that paper (the chosen breaks; `b` is each line's badness):
//
//   @firstpass ... (no feasible breaks at \pretolerance 100)
//   @secondpass
//   ... and the one second            @ via @@0 b=0 p=0 d=100     @@2: line 1.2 t=100
//   ... run of weighed im-            @\discretionary via @@2 b=5 p=50 d=2725   @@4: line 2.2- t=2825
//   ... against site floor can so site   @ via @@4 b=0 p=0 d=100     @@8: line 3.2 t=2925
//   ... its that window one repeats   @ via @@8 b=0 p=0 d=100     @@13: line 4.2 t=3025
//   ... the improves while that when  @ via @@13 b=15 p=0 d=625    @@16: line 5.3 t=3650
//   change while data the a site while.  @\par via @@16 b=0 d=100  @@17: line 6.2- t=3750
//
// The page's TeX breaker drew this paragraph with an overfull second line ("sec-" / "ond ...")
// because the face it measured (the app's serif, before the paper's look arrived) has a space of
// 0.2 em, and it took that for TeX's interword glue; with TeX's widths and glue it breaks as TeX.
describe('the Pages lines paper, as TeX broke it', () => {
  const PARA =
    'Steady noise a the measured noise table follow the the and the one second steady another experiment weighed moves reader held run of weighed improves result how floor every the fresh window against site floor can so site repeats result from another when noise moves its that window one repeats against a from steady second a floor measured the improves while that when change while data the a site while.';
  const font = { name: 'cmr10', size: 10.95 };
  const words = (): WordInput[] => {
    let at = 0;
    return PARA.split(' ').map((text) => {
      const w = { runs: [{ text, font }], from: at, to: at + text.length };
      at += text.length + 1;
      return w;
    });
  };
  const lines = (r: BreakResult, items: Item[]) =>
    r.lines.map((l) => {
      const first = items[l.start]!;
      return `${PARA.slice(first.kind === 'box' ? first.from! : 0, l.to)}${l.hyphen ? '-' : ''}`;
    });

  test('the same lines, badness and demerits as TeX’s trace', () => {
    const items = paragraphItems(words(), { metrics, hyphenate: hyphenateEnglish, body: font });
    const r = breakParagraph(items, 360);
    expect(lines(r, items)).toEqual([
      'Steady noise a the measured noise table follow the the and the one second',
      'steady another experiment weighed moves reader held run of weighed im-',
      'proves result how floor every the fresh window against site floor can so site',
      'repeats result from another when noise moves its that window one repeats',
      'against a from steady second a floor measured the improves while that when',
      'change while data the a site while.',
    ]);
    expect(r.lines.map((l) => l.badness)).toEqual([0, 5, 0, 0, 15, 0]);
    expect(r.pass).toBe('second');
    expect(r.demerits).toBe(3750);
    expect(r.overfull).toBe(0);
  });
});

// ---------------------------------------------------------------- the algorithm itself

describe('TeX rules', () => {
  test("badness is TeX's integer formula", () => {
    const sp = 65536;
    expect(badness(0, 10)).toBe(0);
    expect(badness(10, 0)).toBe(10000);
    expect(badness(sp, sp)).toBe(100); // stretched by all of its stretch
    expect(badness(sp, 2 * sp)).toBe(12); // by half: 12.5 rounds down, a decent line
    expect(badness(3 * sp, sp)).toBe(2698); // not 2700: TeX's cube is approximate
    expect(badness(5 * sp, sp)).toBe(10000);
  });

  test('space factor: after a sentence, after a capital, through closing marks', () => {
    expect(spaceFactor('end.', NONFRENCH_SPACING)).toBe(3000);
    expect(spaceFactor('end.)', NONFRENCH_SPACING)).toBe(3000);
    expect(spaceFactor('IEEE.', NONFRENCH_SPACING)).toBe(1000);
    expect(spaceFactor('AI', NONFRENCH_SPACING)).toBe(999);
    expect(spaceFactor('so,', NONFRENCH_SPACING)).toBe(1250);
    expect(spaceFactor('end.', sfcodesFor(1006))).toBe(1006);
    expect(spaceFactor('end.', sfcodesFor(1000))).toBe(1000);
  });

  const font = { name: 'ptmr7t', size: 10 };
  const ws = (text: string, from = 0): WordInput[] => {
    let at = from;
    return text.split(' ').map((t) => {
      const w = { runs: [{ text: t, font }], from: at, to: at + t.length };
      at += t.length + 1;
      return w;
    });
  };

  test('items: sentence space, ties, typed hyphens, and the first word is never hyphenated', () => {
    const items = paragraphItems(ws('Hyphenation works. Data-driven layout'), {
      metrics,
      hyphenate: hyphenateEnglish,
    });
    const g = metrics.space(font);
    const glue = items.filter((i) => i.kind === 'glue');
    expect(glue[0]).toMatchObject({ width: g.width, stretch: g.stretch });
    expect(glue[1]).toMatchObject({ width: g.width + g.extra, stretch: g.stretch * 3 });
    const pens = items.filter((i) => i.kind === 'penalty');
    // "Data-" is a typed hyphen; "layout" has lay-out; "Hyphenation", first, has none.
    const auto = pens.filter((p) => p.kind === 'penalty' && p.auto);
    expect(hyphenateEnglish('Hyphenation').length).toBeGreaterThan(0);
    expect(auto).toHaveLength(hyphenateEnglish('works').length + hyphenateEnglish('layout').length);
    expect(items.find((i) => i.kind === 'box' && i.text === 'Data-')).toBeDefined();
    expect(items.some((i) => i.kind === 'box' && i.text === 'Hy')).toBe(false);
    const tied = paragraphItems([{ ...ws('Fig.')[0]!, tie: true }, ...ws('3', 5)], { metrics });
    expect(tied[1]).toEqual({ kind: 'penalty', width: 0, penalty: INF_PENALTY, flagged: false });
    expect(tied[2]).toMatchObject({ width: g.width }); // a plain space after the tie
  });

  test('unbroken, a word costs its whole width as TeX sets it', () => {
    const items = paragraphItems(ws('the difficult office'), {
      metrics,
      hyphenate: hyphenateEnglish,
    });
    const boxes = (from: number) =>
      items.filter((i) => i.kind === 'box' && i.from! >= from && i.from! < from + 9);
    const sum = boxes(4).reduce((a, b) => a + b.width, 0);
    expect(sum).toBeCloseTo(metrics.width('difficult', font), 9);
  });

  test('the first pass never hyphenates; the second does; the last always ends', () => {
    const text =
      'Latent world models enable agents to predict the consequences of actions and plan from visual observations in a compact latent space';
    const items = paragraphItems(ws(text), { metrics, hyphenate: hyphenateEnglish });
    const seen = new Set<string>();
    for (let width = 100; width <= 300; width += 2) {
      const r = breakParagraph(items, width, {});
      seen.add(r.pass);
      if (r.pass === 'first') expect(r.lines.some((l) => l.hyphen)).toBe(false);
    }
    expect(seen).toEqual(new Set(['first', 'second']));
    // Far too narrow for tolerance 200: TeX's last pass still gives lines (overfull ones)
    // rather than nothing; with emergency stretch a third pass is tried before that.
    const narrow = breakParagraph(items, 40, {});
    expect(narrow.pass).toBe('second');
    expect(narrow.overfull).toBeGreaterThan(0);
    expect(narrow.lines.at(-1)!.end).toBe(items.length - 1);
    const helped = breakParagraph(items, 40, { params: { emergencystretch: 30 } });
    expect(helped.pass).toBe('emergency');
  });

  test('lines cover the items in order, and ratios set every line to the width', () => {
    for (const para of paragraphs['lind-jepa'].filter((p) => !skip(p))) {
      const S = setup('lind-jepa');
      const items = paragraphItems(wordsOf(para, S.font), {
        ...S.options,
        indent: para.indent * (72.27 / 72),
      });
      for (const policy of ['tex', 'first-fit'] as const) {
        const r = breakParagraph(items, S.width, { policy, params: S.params });
        expect(r.lines.at(-1)!.end).toBe(items.length - 1);
        r.lines.forEach((l, i) => {
          if (i > 0) expect(l.start).toBeGreaterThan(r.lines[i - 1]!.end);
          if (i === r.lines.length - 1) return;
          let stretch = 0;
          let shrink = 0;
          for (let j = l.start; j < l.end; j++) {
            const it = items[j]!;
            if (it.kind === 'glue') {
              stretch += it.stretch;
              shrink += it.shrink;
            }
          }
          const set = l.natural + l.ratio * (l.ratio > 0 ? stretch : shrink);
          if (l.ratio > -1) expect(set).toBeCloseTo(S.width, 6);
          if (policy === 'first-fit') expect(l.natural).toBeLessThanOrEqual(S.width + 1e-9);
        });
      }
    }
  });
});

// G1-F2: `\emph` in `article` at 11pt (cmr10 and cmti10 at 10.95pt, \hsize 360pt, LaTeX's
// defaults). The numbers are TeX's own, from pdflatex on these paragraphs: `\showbox` of the
// lines and of `\hbox{\emph{latency different} the}`, and `\tracingparagraphs=1`.
describe('emphasis, as TeX sets and breaks it', () => {
  const tm = new TableMetrics([cmr10, cmti10] as unknown as FontTable[]);
  const R: FontRef = { name: 'cmr10', size: 10.95 };
  const I: FontRef = { name: 'cmti10', size: 10.95 };
  /** Words of a paragraph, `\emph{…}` as italic runs, the last one ending the emphasis; source
   * offsets as if the words were joined by single spaces. */
  const wordsOfTex = (source: string): WordInput[] => {
    let italic = false;
    let at = 0;
    return source.split(' ').map((token) => {
      let text = token;
      if (text.startsWith('\\emph{')) [text, italic] = [text.slice(6), true];
      const [inside, after] = text.split('}') as [string, string | undefined];
      const runs: WordInput['runs'] = [
        { text: inside, font: italic ? I : R, ...(after === undefined ? {} : { italic: true }) },
      ];
      if (after !== undefined) [italic, text] = [false, inside + after];
      if (after) runs.push({ text: after, font: R });
      const word = { runs, from: at, to: at + text.length };
      at += text.length + 1;
      return word;
    });
  };
  const itemsOf = (source: string, hyphenate = true) =>
    paragraphItems(wordsOfTex(source), {
      metrics: tm,
      body: R,
      ...(hyphenate ? { hyphenate: hyphenateEnglish } : {}),
    });
  /** The last word of each line, as TeX's lines end. */
  const lineEnds = (source: string, r: BreakResult) => {
    const plain = source.replace(/\\emph\{([^}]*)\}/g, '$1');
    return r.lines.map((l) => plain.slice(0, l.to).split(' ').at(-1)! + (l.hyphen ? '-' : ''));
  };

  test('the italic correction after it is in the items, a kern before the space', () => {
    const items = itemsOf('Only single single persistence \\emph{latency different} the', false);
    const at = items.findIndex((it) => it.kind === 'box' && it.text === 'different');
    const glue = (i: number) => {
      const it = items[i]!;
      if (it.kind !== 'glue') throw new Error(`item ${i} is not glue`);
      return [it.width, it.stretch, it.shrink];
    };
    // \hbox{\itshape latency} is 33.57974pt and \hbox{\itshape different} 39.59612pt.
    expect(items[at - 2]!.width).toBeCloseTo(33.57974, 3);
    expect(items[at]!.width).toBeCloseTo(39.59612, 3);
    // Between them, cmti10's space: 3.91763pt plus 1.67899pt minus 1.11932pt.
    glue(at - 1).forEach((v, i) => expect(v).toBeCloseTo([3.91763, 1.67899, 1.11932][i]!, 4));
    // After them, \kern 1.03873 (the italic correction of t), then cmr10's space.
    glue(at + 1).forEach((v, i) => expect(v).toBeCloseTo([1.03873, 0, 0][i]!, 4));
    glue(at + 2).forEach((v, i) => expect(v).toBeCloseTo([3.65, 1.825, 1.21666][i]!, 4));
    // None before a full stop or a comma (\nocorrlist): \emph{latency different}. is 80.13516pt.
    const dot = itemsOf('\\emph{latency different}.', false);
    const width = dot.filter((it) => it.kind !== 'penalty').reduce((w, it) => w + it.width, 0);
    expect(width).toBeCloseTo(80.13516, 3);
  });

  test('a line that goes on past the emphasis has the kern: the line ends TeX chose', () => {
    // TeX: first pass fails; second pass, `sequentially` b=182 (glue set 1.22238), then
    // `channel.` b=0; total demerits 46864. Without the kern, `sequentially chan-` fits.
    const source =
      'Only single single persistence \\emph{latency different} the versions sequentially channel.';
    const r = breakParagraph(itemsOf(source), 360, { policy: 'tex' });
    expect(lineEnds(source, r)).toEqual(['sequentially', 'channel.']);
    expect(r.pass).toBe('second');
    expect(r.lines.map((l) => l.badness)).toEqual([182, 0]);
    expect(r.demerits).toBe(46864);
    expect(r.lines[0]!.ratio).toBeCloseTo(1.22238, 3);
  });

  test('a line that ends at the emphasis breaks at the kern, and leaves it out', () => {
    // TeX: `@\kern via @@0 b=0`, first pass, total demerits 200. The kern stays in the line at
    // width 0, so the line is set with glue set 0.09222 (0.04 with the kern's width in it).
    const source =
      'Are sequence same were the every region for clients within \\emph{persistence that} insertions guarantees only writers.';
    const r = breakParagraph(itemsOf(source), 360, { policy: 'tex' });
    expect(lineEnds(source, r)).toEqual(['that', 'writers.']);
    expect(r.pass).toBe('first');
    expect(r.lines.map((l) => l.badness)).toEqual([0, 0]);
    expect(r.demerits).toBe(200);
    expect(r.lines[0]!.ratio).toBeCloseTo(0.09222, 3);
  });
});
