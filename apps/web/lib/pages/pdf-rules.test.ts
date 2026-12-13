// The rules a build's PDF draws (pdf-rules.ts): read from pdf.js's operator list of a page, as
// pdfTeX and xdvipdfmx write a `\hrule` (a line stroked as thick as the rule) or a filled box; the
// bars just outside a block's rectangle that SyncTeX leaves out; and the footnote rule's width.
import { describe, expect, test, vi } from 'vitest';
import {
  edgeRules,
  footRuleOf,
  footRuleWidth,
  onFootRule,
  OPS,
  type PdfRule,
  rulesOf,
  type Run,
  setFootRule,
} from './pdf-rules';

const LETTER = [0, 0, 612, 792];

/** A one-page PDF of US letter size whose page draws `content`, offsets and all. */
function pdfOf(content: string): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let out = '%PDF-1.5\n';
  const at: number[] = [];
  objects.forEach((o, i) => {
    at.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const a of at) out += `${String(a).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

async function pdfjs() {
  return import('../../node_modules/pdfjs-dist/legacy/build/pdf.mjs');
}

/** The rules pdf.js reads on the page that draws `content`. */
async function read(content: string) {
  const lib = await pdfjs();
  const task = lib.getDocument({ data: pdfOf(content), verbosity: 0 });
  const page = await (await task.promise).getPage(1);
  const rules = rulesOf(await page.getOperatorList(), page.view);
  await task.destroy();
  return rules;
}

const near = (r: PdfRule | undefined, want: Omit<PdfRule, 'color'> & { color?: string }) => {
  expect(r).toBeDefined();
  expect(r!.x).toBeCloseTo(want.x, 2);
  expect(r!.y).toBeCloseTo(want.y, 2);
  expect(r!.w).toBeCloseTo(want.w, 2);
  expect(r!.h).toBeCloseTo(want.h, 2);
  if (want.color) expect(r!.color).toBe(want.color);
};

describe('rulesOf', () => {
  test("pdf.js's operator numbers are the ones read", async () => {
    const lib = await pdfjs();
    for (const [name, n] of Object.entries(OPS))
      expect(lib.OPS[name as keyof typeof lib.OPS], name).toBe(n);
  });

  test("pdfTeX's \\hrule: a line stroked along x, as thick as its width, where the PDF draws it", async () => {
    // As pdfTeX writes a title block's 1pt bar 1in from the top and the head's 0.4pt rule.
    const rules = await read(
      [
        'q 1 0 0 1 72 720 cm 0 J 0.996 w 0 0 m 468 0 l S Q',
        'q 1 0 0 1 72 740 cm 0 J 0.398 w 0 0 m 468 0 l S Q',
      ].join('\n'),
    );
    expect(rules).toHaveLength(2);
    near(rules[0], { x: 72, y: 72 - 0.498, w: 468, h: 0.996, color: '#000000' });
    near(rules[1], { x: 72, y: 52 - 0.199, w: 468, h: 0.398 });
  });

  test("xdvipdfmx's: the line drawn under the page's transform, inside a group", async () => {
    const rules = await read(
      'q 1 0 0 1 72 769.89 cm q 0.3985 w 0 -591.17 m 91.456 -591.17 l S Q Q',
    );
    expect(rules).toHaveLength(1);
    near(rules[0]!, { x: 72, y: 792 - 178.72 - 0.19925, w: 91.456, h: 0.3985 });
  });

  test('a filled bar is a rule, in its colour; a box, a vertical line or a curve is not', async () => {
    const rules = await read(
      [
        '1 0 0 rg 100 600 200 4 re f',
        '0 g 100 500 20 20 re f',
        'q 2 w 50 100 m 50 300 l S Q',
        'q 1 w 300 300 m 350 320 400 300 450 300 c S Q',
        '0.5 g 100 400 30 0.5 re f',
      ].join('\n'),
    );
    expect(rules).toHaveLength(2);
    near(rules[0]!, { x: 100, y: 188, w: 200, h: 4, color: '#ff0000' });
    near(rules[1]!, { x: 100, y: 391.5, w: 30, h: 0.5, color: '#808080' });
  });

  test('a scaled form draws its rule scaled, and the state after it is the page’s again', () => {
    const list = {
      fnArray: [
        OPS.paintFormXObjectBegin,
        OPS.setLineWidth,
        OPS.constructPath,
        OPS.paintFormXObjectEnd,
        OPS.constructPath,
      ],
      argsArray: [
        [
          [2, 0, 0, 2, 10, 20],
          [0, 0, 100, 100],
        ],
        [1],
        [OPS.stroke, [null], new Float32Array([0, 50, 40, 50])],
        null,
        [OPS.stroke, [null], new Float32Array([0, 50, 40, 50])],
      ],
    };
    const rules = rulesOf(list, LETTER);
    expect(rules).toHaveLength(2);
    near(rules[0]!, { x: 10, y: 792 - 121, w: 80, h: 2 });
    near(rules[1]!, { x: 0, y: 792 - 50.5, w: 40, h: 1 });
  });
});

/** A run of text whose baseline starts at (x, y from the top), of `size` points, `w` wide. */
const run = (x: number, y: number, w: number, size = 10): Run => ({
  transform: [size, 0, 0, size, x, 792 - y],
  width: w,
});
const bar = (x: number, y: number, w: number, h = 1): PdfRule => ({ x, y, w, h, color: '#000' });
const BODY = { top: 72, bottom: 720 };

describe('edgeRules', () => {
  // A title block across both columns, as SyncTeX boxes it: from its first line's top.
  const title = { page: 1, x: 72, y: 94, w: 468, h: 80 };

  test("a title block's bars, above its rectangle and below it, in the space SyncTeX leaves out", () => {
    const top = bar(72, 72, 468, 4);
    const bottom = bar(72, 196, 468, 1);
    const { above, below } = edgeRules(title, [top, bottom], [run(72, 220, 200)], LETTER, [], BODY);
    expect(above).toEqual([top]);
    expect(below).toEqual([bottom]);
  });

  test("not the running head's rule, above the text block; nor a rule past printed text", () => {
    const head = bar(72, 60, 468, 0.4);
    const pastText = bar(72, 200, 468, 1);
    const { above, below } = edgeRules(
      title,
      [head, pastText],
      [run(80, 190, 300)],
      LETTER,
      [],
      BODY,
    );
    expect(above).toEqual([]);
    expect(below).toEqual([]);
  });

  test('not a rule narrower than the block (a footnote rule), nor one outside its width', () => {
    const table = { page: 1, x: 72, y: 500, w: 228, h: 100 };
    const footnote = bar(72, 640, 91, 0.4);
    const otherColumn = bar(312, 480, 228, 1);
    const { above, below } = edgeRules(table, [footnote, otherColumn], [], LETTER, [], BODY);
    expect(above).toEqual([]);
    expect(below).toEqual([]);
  });

  test("a rule between two blocks is the lower one's, drawn once", () => {
    const upper = { page: 1, x: 72, y: 100, w: 228, h: 100 };
    const lower = { page: 1, x: 72, y: 220, w: 228, h: 100 };
    const between = bar(72, 210, 228, 0.5);
    expect(edgeRules(upper, [between], [], LETTER, [lower], BODY).below).toEqual([]);
    expect(edgeRules(lower, [between], [], LETTER, [upper], BODY).above).toEqual([between]);
  });

  test('a rule inside the rectangle is its picture’s already', () => {
    const inside = bar(72, 130, 468, 1);
    const { above, below } = edgeRules(title, [inside], [], LETTER, [], BODY);
    expect(above).toEqual([]);
    expect(below).toEqual([]);
  });
});

describe('footRuleWidth', () => {
  test("the rule just above a note at its column's left: the class's \\footnoterule", () => {
    const rules = new Map([[2, [bar(72, 52, 468, 0.4), bar(72, 650, 91.456, 0.4)]]]);
    const notes = [{ page: 2, x: 72, y: 654 }];
    expect(footRuleWidth(notes, (n) => rules.get(n) ?? [])).toBeCloseTo(91.456, 3);
  });

  test("in the second column; a page's first note without one gives way to the next", () => {
    const rules = new Map([
      [1, [bar(72, 300, 200, 1)]],
      [3, [bar(318, 640, 120, 0.4)]],
    ]);
    const notes = [
      { page: 1, x: 72, y: 654 },
      { page: 3, x: 318, y: 644 },
    ];
    expect(footRuleWidth(notes, (n) => rules.get(n) ?? [])).toBe(120);
  });

  test('none where the class draws none, or the paper has no note', () => {
    expect(footRuleWidth([{ page: 1, x: 72, y: 654 }], () => [])).toBeNull();
    expect(footRuleWidth([], () => [bar(72, 650, 91, 0.4)])).toBeNull();
  });

  test('is told to the notes when it changes, and only then', () => {
    const root = {} as HTMLElement;
    const heard = vi.fn();
    const stop = onFootRule(root, heard);
    expect(footRuleOf(root)).toBeNull();
    setFootRule(root, 91.456);
    setFootRule(root, 91.456);
    expect(footRuleOf(root)).toBe(91.456);
    expect(heard).toHaveBeenCalledTimes(1);
    setFootRule(root, null);
    expect(footRuleOf(root)).toBeNull();
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    setFootRule(root, 10);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
