// The line policies of the Pages view (lines.ts, P17b): TeX's total fit read through the page's own
// measure, and the lines above the caret kept frozen while a block is typed in.
import { schema } from '@paperweave/bridge';
import { expect, test } from 'vitest';
import {
  ATOM,
  breakText,
  drawnWidth,
  FIT,
  keepLines,
  type Line,
  lineDecorations,
  type LineSetting,
  type Measure,
  type Para,
  readPara,
  type Setting,
  slackOf,
  texLine,
  widthOf,
  wordEnd,
} from './lines';

// A font where every character is 7 px wide and a space 3 px: widths are easy to check.
const measure: Measure = (text) => [...text].reduce((w, c) => w + (c === ' ' ? 3 : 7), 0);
const para = (text: string): Para => ({ text, runs: [{ from: 0, to: text.length, font: 'f' }] });
const set: Setting = { width: 420, indent: 21, justify: true };
/** A word space of TeX's lines is drawn between two thirds of the face's (3 px) and twice it
 * (`SHRINK`, `STRETCH`); its letters within `FIT` of their size. */
const LEAST = 2;
const MOST = 6;

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
const VOCABULARY = (
  'the a measured signal of each run improves when its window is held steady and every sample ' +
  'is weighed against the noise floor that the instrument reports so that a reader can follow ' +
  'how one change in the method moves the result through the table below while the second ' +
  'experiment repeats it with fresh data from another site'
).split(' ');
const prose = (rnd: () => number, n: number) =>
  Array.from({ length: n }, () => VOCABULARY[Math.floor(rnd() * VOCABULARY.length)]).join(' ');

/** Every character on exactly one line, in order; the drawn lines fill the measure. */
function wellFormed(p: Para, lines: Line[], s: Setting, policy: 'tex' | 'first-fit') {
  expect(lines[0].from).toBe(0);
  expect(lines.at(-1)!.to).toBe(p.text.length);
  lines.forEach((l, i) => {
    if (i > 0) expect(l.from).toBe(lines[i - 1].to);
    const avail = s.width - (i === 0 ? s.indent : 0);
    const gaps = [...p.text.slice(l.from, l.to - l.trail)].filter((c) => c === ' ').length;
    const fit = l.fit ?? 1;
    const drawn = drawnWidth(p, l);
    // First fit draws its letters at their size; TeX's lines within `FIT` of it, and their word
    // spaces between two thirds of the face's and twice it.
    const gap = fit * 3 + l.space;
    const inside =
      policy === 'first-fit'
        ? l.fit === undefined
        : Math.abs(fit - 1) <= FIT + 1e-9 && (!gaps || (gap >= LEAST - 1e-9 && gap <= MOST + 1e-9));
    expect(inside, `line ${i}: letters at ${fit} of their size, spaces of ${gap} px`).toBe(true);
    // Where the letters may not give more, a line is wider than its room (and stands out) or,
    // stretched, ends short of it; else it fills it, short of 0.02 px.
    const filled = () =>
      fit <= 1 - FIT + 1e-9
        ? expect(drawn).toBeGreaterThan(avail - 0.02)
        : fit >= 1 + FIT - 1e-9
          ? expect(drawn).toBeLessThan(avail - 0.02)
          : expect(drawn).toBeCloseTo(avail - 0.02, 6);
    // The last line is not stretched; where it is too wide, TeX shrinks it as any other.
    if (i === lines.length - 1) {
      // First fit never shrinks: its lines fit to 0.01 px.
      if (policy === 'first-fit') return expect(l.space).toBe(0);
      if (l.natural <= avail - 0.02) return expect([l.space, fit]).toEqual([0, 1]);
      expect(fit * 3 + l.space).toBeLessThan(3);
      return filled();
    }
    expect(l.to).toBeGreaterThan(l.from);
    // No line but the first starts with a space; a hyphen ends inside a word.
    expect(p.text[l.to]).not.toBe(' ');
    if (l.hyphen) expect(l.trail).toBe(0);
    else expect(l.trail).toBeGreaterThan(0);
    // Justified: the line as drawn fills its width, short of 0.02 px. A line of one word has no
    // space to stretch.
    if (!gaps) return expect(l.space).toBe(0);
    // First fit only stretches: a line that already fits to the 0.02 px is left as it is.
    if (l.space === 0 && fit === 1) {
      expect(l.natural).toBeGreaterThanOrEqual(avail - 0.02);
      return expect(l.natural).toBeLessThanOrEqual(avail + 0.01);
    }
    filled();
  });
}

const ends = (lines: Line[]) => lines.map((l) => `${l.to}${l.hyphen ? '-' : ''}`);

test('tex: an oversized inline atom may stand alone, but a breakable line reserves each row', () => {
  const s = { width: 330, indent: 0, justify: true };
  const p: Para = {
    text: `Here ${ATOM} ends.`,
    runs: [
      { from: 0, to: 5, font: 'f' },
      { from: 5, to: 6, font: '', atom: 274 },
      { from: 6, to: 12, font: 'f' },
    ],
  };
  const overfull = (canWrap: boolean) => !canWrap;
  const lines = breakText(p, s, measure, { policy: 'tex', overfull }).lines;
  expect(lines).toHaveLength(2);
  expect(lines.every((line) => drawnWidth(p, line) <= s.width)).toBe(true);

  const atom: Para = { text: ATOM, runs: [{ from: 0, to: 1, font: '', atom: 350 }] };
  const alone = breakText(atom, s, measure, { policy: 'tex', overfull });
  expect(alone.loose).toBeUndefined();
  expect(alone.lines.map((line) => drawnWidth(atom, line))).toEqual([350]);
});

test('tex: repairing a wide raw atom preserves the fitting lines above it', () => {
  const text = `Field crews check the bridge before opening the lane each morning. ${ATOM} an extra label at the end of the report.`;
  const at = text.indexOf(ATOM);
  const p: Para = {
    text,
    runs: [
      { from: 0, to: at, font: 'f' },
      { from: at, to: at + 1, font: '', atom: 131 },
      { from: at + 1, to: text.length, font: 'f' },
    ],
  };
  const s = { width: 175, indent: 0, justify: true };
  const original = breakText(p, s, measure, { policy: 'tex', overfull: () => true });
  const prefix = original.lines.slice(0, 2);
  expect(prefix.map(({ from, to }) => text.slice(from, to))).toEqual([
    'Field crews check the bridge ',
    'before opening the lane each ',
  ]);
  expect(prefix.every((line) => drawnWidth(p, line) <= s.width)).toBe(true);
  expect(drawnWidth(p, original.lines[2])).toBeGreaterThan(s.width);

  for (const frozen of [[], prefix.slice(0, 1)]) {
    const options = {
      policy: 'tex' as const,
      frozen,
      overfull: (canWrap: boolean) => !canWrap,
      keepFittingPrefix: () => true,
    };
    const repaired = breakText(p, s, measure, options);
    expect(repaired.lines.slice(0, 2)).toEqual(prefix);
    expect(repaired.frozen).toBe(frozen.length);
    expect(repaired.lines).toHaveLength(6);
    expect(repaired.lines.every((line) => drawnWidth(p, line) <= s.width)).toBe(true);
    expect(repaired.lines.map(({ from, to }) => text.slice(from, to)).join('')).toBe(text);
  }
});

test('holding a command keeps the exact fit above it as the field widens', () => {
  const head = `${'a'.repeat(24)} ${'b'.repeat(23)} `;
  const width = 330;
  const setting = { width, indent: 0, justify: true };
  const measured: Measure = (text, font) =>
    measure(text, font) + 2 * [...text].filter((c) => c === ' ').length;
  const withCommand = (atom: number): Para => ({
    text: `${head}${ATOM} ends.`,
    runs: [
      { from: 0, to: head.length, font: 'f' },
      { from: head.length, to: head.length + 1, font: '', atom },
      { from: head.length + 1, to: head.length + 7, font: 'f' },
    ],
  });
  let paragraph = withCommand(20);
  let lines = [
    texLine(paragraph, 0, head.length, 1, false, width, true, measured, 5),
    texLine(paragraph, head.length, paragraph.text.length, 0, false, width, false, measured, 5),
  ];
  const first = lines[0];
  expect(first.natural).toBe(334);
  expect(first.fit).toBeLessThan(1);
  expect(first.space).toBeLessThan(0);
  expect(drawnWidth(paragraph, first)).toBeCloseTo(329.98, 6);

  for (const fieldWidth of [75, 160]) {
    const draft = withCommand(fieldWidth);
    lines = keepLines(draft, lines, (offset) => offset, setting, measured, paragraph)!;
    expect(ends(lines)).toEqual([`${head.length}`, `${draft.text.length}`]);
    expect(drawnWidth(draft, lines[0])).toBeCloseTo(329.98, 6);
    expect(lines[0]).toEqual(first);
    expect(drawnWidth(draft, lines[1])).toBe(fieldWidth + 40);
    paragraph = draft;
  }
});

test('tex: every character on one line, justified lines filled, shrinking as TeX does', () => {
  const rnd = seeded(3);
  let shrunk = 0;
  let hyphens = 0;
  for (let k = 0; k < 60; k++) {
    const p = para(prose(rnd, 40 + Math.floor(rnd() * 80)));
    const { lines, frozen } = breakText(p, set, measure, { policy: 'tex' });
    expect(frozen).toBe(0);
    wellFormed(p, lines, set, 'tex');
    shrunk += lines.filter((l) => l.space < 0).length;
    hyphens += lines.filter((l) => l.hyphen).length;
  }
  // TeX shrinks spaces where first fit only stretches, and hyphenates where it must.
  expect(shrunk).toBeGreaterThan(0);
  expect(hyphens).toBeGreaterThan(0);
});

test('tex and first-fit are different policies', () => {
  const rnd = seeded(11);
  let differ = 0;
  for (let k = 0; k < 30; k++) {
    const p = para(prose(rnd, 90));
    const a = breakText(p, set, measure, { policy: 'tex' }).lines;
    const b = breakText(p, set, measure, { policy: 'first-fit' }).lines;
    wellFormed(p, b, set, 'first-fit');
    if (ends(a).join() !== ends(b).join()) differ++;
  }
  expect(differ).toBeGreaterThan(10);
});

test('a tie is never a line end', () => {
  const rnd = seeded(5);
  for (let k = 0; k < 30; k++) {
    const words = prose(rnd, 80).split(' ');
    const text = words
      .map((w, i) => (i % 3 === 2 ? `${w}\u00a0` : `${w} `))
      .join('')
      .trimEnd();
    for (const policy of ['tex', 'first-fit'] as const) {
      const { lines } = breakText(para(text), set, measure, { policy });
      for (const l of lines.slice(0, -1)) expect(text[l.to - 1]).not.toBe('\u00a0');
    }
  }
});

/**
 * Type `typed` at the end of a paragraph a key at a time, each time breaking again with the lines
 * above the caret's line frozen (as the view does), and say whether any line above the caret ever
 * changed from what was on the screen before the key.
 */
function typeAtEnd(text: string, typed: string, policy: 'tex' | 'first-fit', freeze: boolean) {
  let p = para(text);
  let lines = breakText(p, set, measure, { policy }).lines;
  let moved = 0;
  for (const ch of typed) {
    p = para(p.text + ch);
    const caret = p.text.length;
    // The lines above the caret's: all that end at or before it, the last line apart.
    const frozen: Line[] = freeze ? lines.slice(0, -1).filter((l) => l.to <= caret) : [];
    const next = breakText(p, set, measure, { policy, frozen });
    const caretLine = next.lines.findIndex((l) => l.to >= caret);
    for (let i = 0; i < caretLine && i < lines.length - 1; i++)
      if (next.lines[i].to !== lines[i].to || next.lines[i].hyphen !== lines[i].hyphen) moved++;
    wellFormed(p, next.lines, set, policy);
    lines = next.lines;
  }
  return moved;
}

test('frozen: typing at a paragraph’s end never moves a line above the caret (both policies)', () => {
  const rnd = seeded(17);
  let movedWithout = 0;
  for (let k = 0; k < 12; k++) {
    const text = prose(rnd, 70);
    const typed = ` ${prose(rnd, 60)}`;
    for (const policy of ['tex', 'first-fit'] as const)
      expect(typeAtEnd(text, typed, policy, true)).toBe(0);
    movedWithout += typeAtEnd(text, typed, 'tex', false);
  }
  // Without the freeze, total fit does move lines above the caret as words are typed below.
  expect(movedWithout).toBeGreaterThan(0);
});

test('frozen: a kept line that can no longer end where it did is broken again', () => {
  const p = para(prose(seeded(23), 90));
  const { lines } = breakText(p, set, measure, { policy: 'tex' });
  const plain = lines.findIndex((l, i) => i > 0 && i < lines.length - 2 && !l.hyphen);
  // Take away the spaces after line `plain`: its last word now runs into the next line's first.
  const l = lines[plain];
  const text = p.text.slice(0, l.to - l.trail) + p.text.slice(l.to);
  const again = breakText(para(text), set, measure, { policy: 'tex', frozen: lines.slice(0, -1) });
  expect(again.frozen).toBe(plain);
  wellFormed(para(text), again.lines, set, 'tex');
  for (let i = 0; i < plain; i++) expect(again.lines[i].to).toBe(lines[i].to);
});

test('an empty block and a block of spaces have one empty line', () => {
  for (const text of ['', '   '])
    for (const policy of ['tex', 'first-fit'] as const) {
      const { lines } = breakText(para(text), set, measure, { policy });
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ from: 0, to: text.length, space: 0 });
    }
});

test('an inline atom is a box of its own width inside its word', () => {
  // `x\uFFFCy` with an atom 140 px wide: no break inside the word, and the width counts.
  const text = `${prose(seeded(29), 30)} x\uFFFCy ${prose(seeded(31), 30)}`;
  const at = text.indexOf('\uFFFC');
  const p: Para = {
    text,
    runs: [
      { from: 0, to: at, font: 'f' },
      { from: at, to: at + 1, font: '', atom: 140 },
      { from: at + 1, to: text.length, font: 'f' },
    ],
  };
  const { lines } = breakText(p, set, measure, { policy: 'tex' });
  for (const l of lines.slice(0, -1)) expect([at, at + 1]).not.toContain(l.to);
  const holder = lines.find((l) => l.from <= at && at < l.to)!;
  expect(holder.natural).toBeGreaterThan(140);
});

// ---------------------------------------------------------------- first fit, measured less

/** First fit as it was before it summed words: every line measured whole at every word. */
function firstFitByLine(p: Para, s: Setting, m: Measure): Line[] {
  const { text } = p;
  const n = text.length;
  const out: Line[] = [];
  const width = (a: number, b: number) => {
    let w = 0;
    for (const r of p.runs) {
      if (r.to <= a) continue;
      if (r.from >= b) break;
      w += r.atom ?? m(text.slice(Math.max(a, r.from), Math.min(b, r.to)), r.font);
    }
    return b > a ? w : 0;
  };
  let from = 0;
  let avail = s.width - s.indent;
  let x = 0;
  const end = (to: number, trail: number, last: boolean) => {
    let gaps = 0;
    for (let c = from; c < to - trail; c++) if (text[c] === ' ' || text[c] === ' ') gaps++;
    const stretch = s.justify && !last;
    // The room a line keeps at its end: 0.02 px for each box it is drawn in (lines.ts slackOf).
    const room = avail - x - slackOf(p, from, to - trail);
    const space = stretch && gaps ? Math.max(0, room / gaps) : 0;
    out.push({ from, to, trail, hyphen: false, space, natural: x });
    from = to;
    avail = s.width;
    x = 0;
  };
  let i = 0;
  while (i < n) {
    let j = i;
    while (j < n && text[j] === ' ') j++;
    let k = j;
    while (k < n && text[k] !== ' ') k++;
    const w = width(from, k);
    if (i !== from && w > avail + 0.01) {
      end(j, j - i, false);
      i = j;
      continue;
    }
    x = w;
    i = k;
  }
  end(n, 0, true);
  return out;
}

/**
 * A face that is not additive, as a real one is not: a kern after some letters when a space
 * follows, and every measurement rounded to 1/64 px as the browser's text is. Counts the strings
 * longer than a word it was asked to measure (the canvas does not cache those).
 */
function kerned() {
  let long = 0;
  const m: Measure = (text) => {
    if (text.length > 24) long++;
    let w = 0;
    for (let c = 0; c < text.length; c++) {
      const ch = text[c];
      w += ch === ' ' ? 3.3 : 6 + ((ch.charCodeAt(0) * 7) % 5) * 0.37;
      if (ch === ' ' && c > 0 && 'aeoy'.includes(text[c - 1])) w -= 0.4;
    }
    return Math.round(w * 64) / 64;
  };
  return { m, long: () => long };
}

test('first fit: the same lines as measuring the whole line at every word', () => {
  const rnd = seeded(41);
  for (let t = 0; t < 400; t++) {
    const text = (t % 7 === 0 ? '  ' : '') + prose(rnd, 5 + Math.floor(rnd() * 120));
    const s: Setting = {
      width: 120 + Math.floor(rnd() * 400) + rnd(),
      indent: Math.floor(rnd() * 30),
      justify: rnd() < 0.8,
    };
    const bold = Math.floor(rnd() * text.length);
    const p: Para = {
      text,
      runs: [
        { from: 0, to: bold, font: 'f' },
        { from: bold, to: text.length, font: 'b' },
      ].filter((r) => r.to > r.from),
    };
    const { m } = kerned();
    const got = breakText(p, s, m, { policy: 'first-fit' }).lines;
    const want = firstFitByLine(p, s, m);
    expect(got.map((l) => [l.from, l.to, l.trail])).toEqual(
      want.map((l) => [l.from, l.to, l.trail]),
    );
    got.forEach((l, li) => {
      expect(l.natural).toBe(want[li].natural);
      expect(l.space).toBeCloseTo(want[li].space, 9);
    });
  }
});

test('first fit: a line is measured whole about once, not once a word', () => {
  const rnd = seeded(43);
  const { m, long } = kerned();
  let lines = 0;
  for (let t = 0; t < 50; t++) {
    const p = para(prose(rnd, 80));
    lines += breakText(p, set, m, { policy: 'first-fit' }).lines.length;
  }
  // Measuring the line whole at every word was about 8 a line here (lines of 420 px); now one for
  // each line's natural width, and one more where a word ends near the edge.
  expect(long() / lines).toBeLessThan(2);
});

test('tex: the word space is TeX’s glue from the setting, not the face’s space character', () => {
  // A stand-in face (the app's serif before the paper's look is known): its space is narrow,
  // 1.5 px beside letters of 7 px. Breaking with that as the glue leaves a paragraph too little
  // stretch and shrink for TeX's tolerance, and the last pass keeps overfull lines, which are
  // never drawn (G1-F18): TeX's lines at any looseness are, and no line is past the column.
  // With TeX's own glue for the body (a third of an em, as Computer Modern's), TeX's lines fit,
  // every line but the last filled to the column.
  const narrow: Measure = (text) => [...text].reduce((w, c) => w + (c === ' ' ? 1.5 : 7), 0);
  const em = 13;
  const glue = { width: em / 3, stretch: em / 6, shrink: em / 9, extra: em / 9 };
  const rnd = seeded(11);
  let overfullFace = 0;
  let overfullTex = 0;
  for (let k = 0; k < 40; k++) {
    const p = para(prose(rnd, 60 + Math.floor(rnd() * 60)));
    const past = (s: Setting) =>
      breakText(p, s, narrow, { policy: 'tex' })
        .lines.slice(0, -1)
        .filter((l, i) => {
          return drawnWidth(p, l) > s.width - (i === 0 ? s.indent : 0) + 0.01;
        }).length;
    overfullFace += past(set);
    overfullTex += past({ ...set, space: glue });
  }
  expect(overfullFace).toBe(0);
  expect(overfullTex).toBe(0);
});

// ---------------------------------------------------------------- Emphasis (G1-F2)

/** The galley's fonts as view.ts writes them, in the served Latin Modern at 11pt (14.545 px). */
const LM = '"PW Latin Modern", "Latin Modern Roman", serif';
const fontOfMarks = (marks: readonly string[]) =>
  `${marks.some((m) => m === 'emph' || m === 'textit') ? 'italic' : 'normal'} 400 14.545px ${LM}`;
const emph = (text: string) => schema.text(text, [schema.marks.emph.create()]);
const block = (...parts: (string | ReturnType<typeof emph>)[]) =>
  schema.nodes.paragraph.create(
    null,
    parts.map((x) => (typeof x === 'string' ? schema.text(x) : x)),
  );

test("emphasis: TeX's italic correction after it, where LaTeX puts one", () => {
  // \emph{latency different} the: cmti10's correction of `t` is 0.094861 of the size.
  const read = (node: ReturnType<typeof block>) => readPara(node, fontOfMarks, () => 0);
  const p = read(block('Only single ', emph('latency different'), ' the'));
  expect(p.runs.map((r) => r.italic)).toEqual([undefined, expect.any(Number), undefined]);
  expect(p.runs[1].italic).toBeCloseTo(0.094861 * 14.545, 9);
  // At the end of the block too (\par is not in \nocorrlist); `ff` ends in its ligature's.
  expect(read(block('so ', emph('stuff'))).runs[1].italic).toBeCloseTo(0.211945 * 14.545, 9);
  // None before a full stop or a comma, none in a face whose numbers are not known (the app's
  // serif before the paper's look), and none after upright type.
  expect(read(block(emph('different'), '. The')).runs[0].italic).toBeUndefined();
  expect(read(block(emph('different'), ', the')).runs[0].italic).toBeUndefined();
  const literata = readPara(
    block(emph('different'), ' the'),
    (m) => `${m.length ? 'italic' : 'normal'} 400 16px literata, serif`,
    () => 0,
  );
  expect(literata.runs[0].italic).toBeUndefined();
  expect(read(block('upright', ' the')).runs.every((r) => r.italic === undefined)).toBe(true);
});

test('emphasis: the correction counts where a line goes on, and is drawn there only', () => {
  // `aaa bbb ccc ddd`, `bbb` italic with a correction of 10 px.
  const p: Para = {
    text: 'aaa bbb ccc ddd',
    runs: [
      { from: 0, to: 4, font: 'f' },
      { from: 4, to: 7, font: 'i', italic: 10 },
      { from: 7, to: 15, font: 'f' },
    ],
  };
  // On a line that goes on past it, the kern is in the width; a line that ends right after it
  // ends at the kern, as TeX breaks there, and leaves it out. The block's end keeps it.
  expect(widthOf(p, 0, 11, measure)).toBe(measure('aaa bbb ccc', 'f') + 10);
  expect(widthOf(p, 0, 7, measure)).toBe(measure('aaa bbb', 'f'));
  const end: Para = { text: 'aaa bbb', runs: [p.runs[0], { ...p.runs[1] }] };
  expect(widthOf(end, 0, 7, measure)).toBe(measure('aaa bbb', 'f') + 10);
  // Each font change is one more box, and the letter with the margin one more.
  expect(slackOf(p, 0, 11)).toBeCloseTo(4 * 0.02, 9);
  expect(slackOf(p, 0, 7)).toBeCloseTo(2 * 0.02, 9);
  expect(slackOf(p, 8, 15)).toBeCloseTo(0.02, 9);

  const s: LineSetting = {
    soft: false,
    split: false,
    width: 1000,
    jumpBefore: () => null,
    column: () => 0,
  };
  const line = (from: number, to: number, trail: number): Line => ({
    from,
    to,
    trail,
    hyphen: false,
    space: 0,
    natural: 0,
  });
  const margins = (lines: Line[]) =>
    lineDecorations(0, lines, s, p)
      .filter(
        (d) =>
          (d as unknown as { type: { attrs?: { class?: string } } }).type.attrs?.class === 'pg-ic',
      )
      .map((d) => [d.from, d.to]);
  // The line goes on past `bbb`: its last letter carries the margin.
  expect(margins([line(0, 12, 1), line(12, 15, 0)])).toEqual([[6, 7]]);
  // The line ends after `bbb`: no margin, as no kern.
  expect(margins([line(0, 8, 1), line(8, 15, 0)])).toEqual([]);
});

test('each line starts with at most one column offset', () => {
  const lines = [0, 8, 16].map((from) => ({
    from,
    to: from + 8,
    trail: 0,
    hyphen: false,
    space: 0,
    natural: 0,
  }));
  const decorations = lineDecorations(20, lines, {
    soft: true,
    split: true,
    width: 100,
    jumpBefore: () => null,
    column: (line) => (line === 0 ? 0 : 1),
  });
  expect(decorations.filter((d) => d.spec.key === 'column-offset').map((d) => d.from)).toEqual([
    28, 36,
  ]);
});

test('a citation continuation puts its visible head before the break and one atom after it', () => {
  const citation = { text: '(Smith and Brown)', head: '(Smith', tail: 'and Brown)', tailWidth: 20 };
  const rest = { trail: 0, hyphen: false, space: 0, natural: 25 };
  const decos = lineDecorations(
    20,
    [
      { ...rest, from: 0, to: 5, citation },
      { ...rest, from: 5, to: 12 },
    ],
    {
      soft: true,
      citationRows: true,
      split: false,
      width: 300,
      jumpBefore: () => null,
      column: () => 0,
    },
  );
  expect(decos.filter((d) => d.from === 25 && d.to === 25).map((d) => d.spec.side)).toEqual([
    -2, -1,
  ]);
  expect(
    decos.filter((d) => d.spec.citationTail).map((d) => [d.from, d.to, d.spec.citationTail]),
  ).toEqual([[25, 26, citation]]);
});

test('squeezedLine: a line whose word spaces are drawn below half a space is found (G1-F27)', async () => {
  const { squeezedLine, MIN_SPACE } = await import('./lines');
  const p = para('aaa bbb ccc ddd');
  const line = (space: number): Line => ({
    from: 0,
    to: 15,
    trail: 0,
    hyphen: false,
    space,
    natural: 0,
  });
  // The face's space is 3 px: half of it may be given up, no more.
  expect(MIN_SPACE).toBe(0.5);
  expect(squeezedLine(p, [line(0), line(-1.5)], measure)).toBe(-1);
  expect(squeezedLine(p, [line(0), line(-1.6)], measure)).toBe(1);
  // The testers' line: `word-spacing: -3.162px` on a space of 4.2 px.
  expect(squeezedLine(p, [line(-3.162 * (3 / 4.2))], measure)).toBe(0);
});

test('a word ends where the spaces or an atom do, its punctuation in it (G1-F31)', () => {
  expect(wordEnd('about durability. We', 10)).toBe(17);
  expect(wordEnd('wages\ufffc. Then', 2)).toBe(5);
  expect(wordEnd('the end', 5)).toBe(7);
  expect(wordEnd('no\u00a0break', 0)).toBe(2);
});

test('a word broken by a hyphen is said whole and once, with no new line pieces (A11Y-WORDS)', () => {
  // "among het-" / "erogeneous parts \emph{here}." with the emphasis its own text node.
  const p: Para = {
    text: 'among heterogeneous parts here.',
    runs: [
      { from: 0, to: 26, font: 'f' },
      { from: 26, to: 30, font: 'i' },
      { from: 30, to: 31, font: 'f' },
    ],
  };
  const lines: Line[] = [
    { from: 0, to: 9, trail: 0, hyphen: true, space: 0, natural: 0 },
    { from: 9, to: 31, trail: 0, hyphen: false, space: 0, natural: 0 },
  ];
  const s: LineSetting = {
    soft: true,
    split: false,
    width: 1000,
    jumpBefore: () => null,
    column: () => 0,
  };
  const out = lineDecorations(0, lines, s, p);
  type Attrs = { class?: string; 'aria-hidden'?: string };
  const pieces = out
    .filter((d) =>
      (d as unknown as { type: { attrs?: Attrs } }).type.attrs?.class?.includes('pg-l'),
    )
    .map((d) => {
      const a = (d as unknown as { type: { attrs: Attrs } }).type.attrs;
      return [d.from, d.to, a['aria-hidden'] ?? ''];
    });
  // The next line's first piece, to the end of its text node (26, where it is already parted
  // from the emphasis), is hidden; the rest of the line is not. No other place is parted.
  expect(pieces).toEqual([
    [0, 9, ''],
    [9, 26, 'true'],
    [26, 31, ''],
  ]);
  // The hyphen says the rest of the word, then what that hidden piece held after it.
  // (Elements enough for the widget: no DOM here.)
  type El = { tag: string; className: string; dataset: Record<string, string>; kids: El[] };
  const doc = {
    createElement(tag: string) {
      const el = {
        tag,
        className: '',
        dataset: {},
        kids: [] as El[],
        append: (c: El) => void el.kids.push(c),
        setAttribute() {
          throw new Error('the hyphen is not hidden: it says the rest of the word');
        },
      };
      return el;
    },
  };
  const was = globalThis.document;
  globalThis.document = doc as never;
  try {
    const hy = out.find((d) => String(d.spec.key).startsWith('hy'))!;
    const dom = (hy as unknown as { type: { toDOM: () => El } }).type.toDOM();
    expect(dom.className).toBe('pg-hy');
    expect(dom.dataset.rest).toBe('erogeneous');
    // After the break: on the next line.
    expect(dom.kids.map((k) => [k.tag, k.dataset.after])).toEqual([
      ['br', undefined],
      ['span', ' parts '],
    ]);
  } finally {
    globalThis.document = was;
  }
});
