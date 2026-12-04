import { expect, test } from 'vitest';
import {
  gposTable,
  gsubTable,
  nameTable,
  parseTfm,
  readNames,
  texMetrics,
  withNames,
  withTexMetrics,
  type Tables,
} from './tfm.ts';

const fix = (x: number) => Math.round(x * 2 ** 20);

/** A `.tfm` with the characters, kerns and ligatures given (design size 10). */
function tfmFile(
  chars: Record<number, number>,
  program: Record<number, { next: number; kern?: number; lig?: number }[]>,
): Buffer {
  const codes = Object.keys(chars).map(Number);
  const bc = Math.min(...codes);
  const ec = Math.max(...codes);
  const widths = [0, ...new Set(Object.values(chars))];
  const kerns: number[] = [];
  const steps: number[][] = [];
  const start = new Map<number, number>();
  for (const [c, list] of Object.entries(program)) {
    start.set(Number(c), steps.length);
    list.forEach((s, i) => {
      const last = i === list.length - 1;
      if (s.kern !== undefined) {
        kerns.push(s.kern);
        const k = kerns.length - 1;
        steps.push([last ? 128 : 0, s.next, 128 + (k >> 8), k & 255]);
      } else steps.push([last ? 128 : 0, s.next, 0, s.lig!]);
    });
  }
  const lh = 2;
  const lf = 6 + lh + (ec - bc + 1) + widths.length + 1 + 1 + 1 + steps.length + kerns.length;
  const out = Buffer.alloc(lf * 4);
  [lf, lh, bc, ec, widths.length, 1, 1, 1, steps.length, kerns.length, 0, 0].forEach((v, i) =>
    out.writeUInt16BE(v, 2 * i),
  );
  let at = 24;
  out.writeInt32BE(0, at);
  out.writeInt32BE(fix(10), at + 4);
  at += lh * 4;
  for (let c = bc; c <= ec; c++, at += 4) {
    if (!(c in chars)) continue;
    out[at] = widths.indexOf(chars[c]!);
    if (start.has(c)) {
      out[at + 2] = 1;
      out[at + 3] = start.get(c)!;
    }
  }
  for (const w of widths) {
    out.writeInt32BE(fix(w), at);
    at += 4;
  }
  at += 12;
  for (const s of steps) {
    Buffer.from(s).copy(out, at);
    at += 4;
  }
  for (const k of kerns) {
    out.writeInt32BE(fix(k), at);
    at += 4;
  }
  return out;
}

test('a .tfm is read: widths, kerns and ligatures, the first rule for a pair winning', () => {
  const tfm = parseTfm(
    tfmFile(
      { 65: 0.75, 86: 0.5, 102: 0.3, 105: 0.25, 12: 0.55 },
      {
        65: [
          { next: 86, kern: -0.08 },
          { next: 86, kern: -0.5 },
        ],
        102: [{ next: 105, lig: 12 }],
      },
    ),
  );
  expect(tfm.designSize).toBe(10);
  expect(tfm.widths.get(65)).toBe(0.75);
  expect(tfm.widths.get(12)).toBeCloseTo(0.55, 5);
  expect(tfm.kerns.get('65 86')).toBeCloseTo(-0.08, 5);
  expect(tfm.ligs.get('102 105')).toBe(12);
  expect(tfm.kerns.size).toBe(1);
});

test('a file that is not a .tfm is refused', () => {
  expect(() => parseTfm(Buffer.from('not a font metric file at all'))).toThrow(/TFM/);
  const good = tfmFile({ 65: 0.5 }, {});
  expect(() => parseTfm(good.subarray(0, good.length - 4))).toThrow(/TFM/);
});

/** A font of four glyphs of 1000 units: .notdef, A, V, fi. */
function font(): Tables {
  const hhea = Buffer.alloc(36);
  hhea.writeUInt16BE(4, 34);
  const hmtx = Buffer.alloc(16);
  [500, 700, 700, 800].forEach((w, i) => hmtx.writeUInt16BE(w, 4 * i));
  const maxp = Buffer.alloc(6);
  maxp.writeUInt16BE(4, 4);
  return new Map([
    ['hhea', hhea],
    ['hmtx', hmtx],
    ['maxp', maxp],
    ['head', Buffer.alloc(54)],
    ['name', nameTable(new Map([[0, 'Copyright 2003 B. Jackowski. GUST Font License']]))],
  ]);
}

test('advances written into a font equal the .tfm within 0.01 pt', () => {
  const tfm = parseTfm(tfmFile({ 65: 0.7512, 86: 0.7, 12: 0.8 }, {}));
  const glyphOf = new Map([
    [65, { gid: 1, width: 700 }],
    [86, { gid: 2, width: 700 }],
    [12, { gid: 3, width: 800 }],
  ]);
  const metrics = texMetrics(tfm, glyphOf, 1000);
  // A is 1.2 units off (0.012 pt at 10 pt design size) and is written; V and fi are not touched.
  expect([...metrics.advances]).toEqual([[1, 751]]);
  const out = withTexMetrics(font(), metrics);
  const hmtx = out.get('hmtx')!;
  for (const [code, glyph] of glyphOf) {
    const written = hmtx.readUInt16BE(4 * glyph.gid) / 1000;
    expect(Math.abs(written - tfm.widths.get(code)!) * tfm.designSize).toBeLessThan(0.01);
  }
});

/** Pair positioning format 1 read back: first glyph to second glyph to value. */
function readKerns(gpos: Buffer): Map<number, number> {
  const pairs = new Map<number, number>();
  const lookupList = gpos.readUInt16BE(8);
  const lookup = lookupList + gpos.readUInt16BE(lookupList + 2);
  const subCount = gpos.readUInt16BE(lookup + 4);
  for (let i = 0; i < subCount; i++) {
    const sub = lookup + gpos.readUInt16BE(lookup + 6 + 2 * i);
    expect(gpos.readUInt16BE(sub)).toBe(1);
    const coverage = sub + gpos.readUInt16BE(sub + 2);
    const firsts = Array.from({ length: gpos.readUInt16BE(coverage + 2) }, (_, k) =>
      gpos.readUInt16BE(coverage + 4 + 2 * k),
    );
    firsts.forEach((first, k) => {
      const set = sub + gpos.readUInt16BE(sub + 10 + 2 * k);
      for (let r = 0; r < gpos.readUInt16BE(set); r++)
        pairs.set(
          first * 65536 + gpos.readUInt16BE(set + 2 + 4 * r),
          gpos.readInt16BE(set + 4 + 4 * r),
        );
    });
  }
  return pairs;
}

test("TeX's kerns are written as a GPOS pair table that reads back", () => {
  const kerns = new Map([
    [1 * 65536 + 2, -80],
    [1 * 65536 + 3, 20],
    [2 * 65536 + 1, -64],
  ]);
  expect(readKerns(gposTable(kerns))).toEqual(kerns);
  // Many pairs go over several subtables, each under 64 KB.
  const many = new Map<number, number>();
  for (let a = 1; a < 200; a++) for (let b = 1; b < 60; b++) many.set(a * 65536 + b, -(a % 7) - 1);
  expect(readKerns(gposTable(many))).toEqual(many);
});

test("TeX's ligatures are written as a GSUB table, the longest sequence first", () => {
  const gsub = gsubTable([
    { parts: [5, 6], glyph: 9 },
    { parts: [5, 5, 6], glyph: 10 },
  ]);
  const lookupList = gsub.readUInt16BE(8);
  const lookup = lookupList + gsub.readUInt16BE(lookupList + 2);
  const sub = lookup + gsub.readUInt16BE(lookup + 6);
  const set = sub + gsub.readUInt16BE(sub + 6);
  expect(gsub.readUInt16BE(set)).toBe(2);
  const first = set + gsub.readUInt16BE(set + 2);
  expect([gsub.readUInt16BE(first), gsub.readUInt16BE(first + 2)]).toEqual([10, 3]);
});

test('a ligature chain is unfolded into the characters typed', () => {
  // f f -> 11 (ff), 11 i -> 12 (ffi)
  const tfm = parseTfm(
    tfmFile(
      { 102: 0.3, 105: 0.25, 11: 0.6, 12: 0.8 },
      { 102: [{ next: 102, lig: 11 }], 11: [{ next: 105, lig: 12 }] },
    ),
  );
  const glyphOf = new Map([
    [102, { gid: 1, width: 300 }],
    [105, { gid: 2, width: 250 }],
    [11, { gid: 3, width: 600 }],
    [12, { gid: 4, width: 800 }],
  ]);
  const { ligatures } = texMetrics(tfm, glyphOf, 1000);
  expect(ligatures).toContainEqual({ parts: [1, 1], glyph: 3 });
  expect(ligatures).toContainEqual({ parts: [1, 1, 2], glyph: 4 });
});

test('the copy is renamed and keeps the original copyright', () => {
  const names = new Map([
    [0, 'Copyright 2003 B. Jackowski. GUST Font License'],
    [1, 'PW Latin Modern'],
    [10, 'Modified copy of lmroman10-regular.otf. Original in TeX Live.'],
  ]);
  const out = withNames(font(), names);
  expect(readNames(out.get('name'))).toEqual(names);
});
