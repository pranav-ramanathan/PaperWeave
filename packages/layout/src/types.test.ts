import { describe, expect, test } from 'vitest';
import { blockRects, looks, paragraphs } from './fixtures/index.ts';
import { INF_PENALTY, type Item, type LineMap, type Slice } from './types.ts';

// Typing of the fixtures is checked by `pnpm typecheck` (the `satisfies` in fixtures/index.ts);
// these tests hold the facts the later layout code leans on.

describe('looks', () => {
  for (const [name, { look }] of Object.entries(looks)) {
    test(`${name}: page, columns and spacing are sane`, () => {
      expect(look.page.width).toBeGreaterThan(0);
      expect(look.page.height).toBeGreaterThan(look.page.width);
      expect(look.columns.length).toBeGreaterThanOrEqual(1);
      for (const c of look.columns) {
        expect(c.right).toBeGreaterThan(c.left);
        expect(c.width).toBeCloseTo(c.right - c.left, 1);
        expect(c.right).toBeLessThanOrEqual(look.page.width);
      }
      expect(look.body.size).toBeGreaterThan(4);
      expect(look.body.size).toBeLessThan(20);
      if (look.leading.value !== null) expect(look.leading.value).toBeGreaterThan(look.body.size);
      expect(look.fonts.some((f) => f.name === look.body.font)).toBe(true);
    });
  }

  test('the two-column IEEE paper has two columns', () => {
    const { look } = looks['ieee-typed'];
    expect(look.columns).toHaveLength(2);
    expect(look.columnSep).toBeCloseTo(12, 0);
    expect(look.page.name).toBe('Letter');
  });

  test('headings are found for section in every paper', () => {
    for (const { look } of Object.values(looks)) expect(look.headings.section).toBeDefined();
  });
});

describe('paragraph truth', () => {
  for (const [name, paras] of Object.entries(paragraphs)) {
    test(`${name}: each paragraph has one break fewer than lines`, () => {
      expect(paras.length).toBeGreaterThan(0);
      for (const p of paras) {
        expect(p.breaks).toHaveLength(p.lines - 1);
        let last = 0;
        for (const [word] of p.breaks) {
          expect(word).toBeGreaterThan(last);
          expect(typeof word).toBe('number');
          expect(word).toBeLessThan(p.words.length);
          last = word;
        }
        expect(p.breaks.filter(([, h]) => h)).toHaveLength(p.hyphenated);
      }
    });
  }
});

describe('block rectangles', () => {
  test('the TikZ paper has both figures, inside the page', () => {
    const rects = blockRects['real-tikz'];
    expect(rects.map((r) => r.env)).toEqual(['figure', 'figure']);
    const { page } = looks['real-tikz'].look;
    for (const r of rects) {
      expect(r.x + r.w).toBeLessThanOrEqual(page.width);
      expect(r.y + r.h).toBeLessThanOrEqual(page.height);
      expect(r.lines[1]).toBeGreaterThanOrEqual(r.lines[0]);
    }
  });
});

describe('plain types', () => {
  test('a LineMap, an Item list and a Slice are JSON and round-trip', () => {
    const map: LineMap = {
      v: 1,
      revision: 'r1',
      pages: [{ page: 1, width: 612, height: 792 }],
      blocks: [
        {
          file: 'main.tex',
          from: 0,
          to: 40,
          hash: 'abc',
          lines: [{ page: 1, x: 49, y: 100, width: 251, to: 20, hyphen: false }],
          confidence: 'exact',
        },
      ],
    };
    const items: Item[] = [
      { kind: 'box', width: 20, text: 'The' },
      { kind: 'glue', width: 3.5, stretch: 1.75, shrink: 1.17 },
      { kind: 'penalty', width: 0, penalty: INF_PENALTY, flagged: false },
    ];
    const slice: Slice = { top: 0, bottom: 600, page: 1, x: 49, y: 58.9 };
    for (const v of [map, items, slice]) expect(JSON.parse(JSON.stringify(v))).toEqual(v);
  });
});
