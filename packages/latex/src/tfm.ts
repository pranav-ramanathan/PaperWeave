// Pages: TeX's own font metrics (a `.tfm`) and the tables that put them into an OpenType font
// (font service, DESIGN 4.4 and D4). Pure: bytes in, bytes out. The worker (apps/workers
// fonts.ts) reads the files out of the TeX image and packs the result as WOFF2.
//
// Why the font file alone is not enough: a twin family's kerns are not TeX's (Times: 13 of 642
// pairs agree), a few advances differ, and fonts join letters TeX does not. So the served font
// carries TeX's advances (`hmtx`), kerns (`GPOS`) and ligatures (`GSUB`) from the `.tfm`, and
// the browser then sets the same line widths TeX did.

/** A `.tfm`, in units of its design size. */
export type Tfm = {
  /** The design size in TeX points. */
  designSize: number;
  /** Character code to advance width. A character the font has has an entry, even of 0. */
  widths: Map<number, number>;
  /** "left right" (character codes) to the kern between them. */
  kerns: Map<string, number>;
  /** "left right" to the character that replaces the pair; -1 for the rarer kinds of ligature
   * step (those that keep one of the two characters), which TeX also does but a font cannot. */
  ligs: Map<string, number>;
};

/**
 * Read a `.tfm` file (TeX font metric format: six counts, then fix_words of 20 fractional bits).
 * The first rule for a pair wins, as in TeX, which runs the left character's program from its
 * start and stops at the first step whose next character is the right one. Boundary characters
 * are not read. Throws on a file that is not a `.tfm`.
 */
export function parseTfm(bytes: Uint8Array): Tfm {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 24) throw new Error('not a TFM file: too short');
  const h = (i: number) => view.getUint16(2 * i);
  const [lf, lh, bc, ec, nw, nh, nd, ni, nl, nk, ne, np] = Array.from({ length: 12 }, (_, i) =>
    h(i),
  );
  if (lf * 4 !== bytes.length || ec + 1 < bc || nw === 0 || bc > 255 || ec > 255)
    throw new Error('not a TFM file: the lengths do not agree');
  if (6 + lh + (ec - bc + 1) + nw + nh + nd + ni + nl + nk + ne + np !== lf)
    throw new Error('not a TFM file: the table sizes do not add up');
  const fix = (word: number) => view.getInt32(word * 4) / 2 ** 20;
  const header = 6;
  const info = header + lh;
  const width = info + (ec - bc + 1);
  const ligKern = width + nw + nh + nd + ni;
  const kern = ligKern + nl;
  const tfm: Tfm = {
    designSize: lh >= 2 ? fix(header + 1) : 10,
    widths: new Map(),
    kerns: new Map(),
    ligs: new Map(),
  };
  for (let c = bc; c <= ec; c++) {
    const widthIndex = view.getUint8((info + c - bc) * 4);
    if (widthIndex === 0 || widthIndex >= nw) continue;
    tfm.widths.set(c, fix(width + widthIndex));
  }
  for (let c = bc; c <= ec; c++) {
    if (!tfm.widths.has(c)) continue;
    const at = (info + c - bc) * 4;
    if ((view.getUint8(at + 2) & 3) !== 1) continue;
    let i = view.getUint8(at + 3);
    const first = ligKern * 4 + i * 4;
    if (i >= nl) continue;
    if (view.getUint8(first) > 128) i = 256 * view.getUint8(first + 2) + view.getUint8(first + 3);
    for (let guard = 0; i < nl && guard < 65536; guard++) {
      const w = (ligKern + i) * 4;
      const [skip, next, op, rest] = [0, 1, 2, 3].map((k) => view.getUint8(w + k));
      if (skip <= 128) {
        const key = `${c} ${next}`;
        if (!tfm.kerns.has(key) && !tfm.ligs.has(key)) {
          if (op >= 128) {
            const k = 256 * (op - 128) + rest;
            if (k < nk) tfm.kerns.set(key, fix(kern + k));
          } else tfm.ligs.set(key, op === 0 ? rest : -1);
        }
      }
      if (skip >= 128) break;
      i += skip + 1;
    }
  }
  return tfm;
}

// ---------------------------------------------------------------- sfnt tables

export type Tables = Map<string, Buffer>;

/** The tables of an OpenType or TrueType file. */
export function readSfnt(data: Uint8Array): { flavor: number; tables: Tables } {
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (buf.length < 12) throw new Error('not an sfnt file');
  const tables: Tables = new Map();
  const count = buf.readUInt16BE(4);
  for (let i = 0; i < count; i++) {
    const at = 12 + 16 * i;
    if (at + 16 > buf.length) throw new Error('not an sfnt file: the directory is cut short');
    const tag = buf.toString('latin1', at, at + 4);
    const offset = buf.readUInt32BE(at + 8);
    const length = buf.readUInt32BE(at + 12);
    if (offset + length > buf.length) throw new Error(`not an sfnt file: ${tag} is cut short`);
    tables.set(tag, buf.subarray(offset, offset + length));
  }
  return { flavor: buf.readUInt32BE(0), tables };
}

const u16 = (...values: number[]) => {
  const b = Buffer.alloc(2 * values.length);
  values.forEach((v, i) => b.writeUInt16BE(v & 0xffff, 2 * i));
  return b;
};

/** The script, feature and lookup lists of a one-feature layout table. */
function layout(feature: string, lookups: Buffer): Buffer {
  const scripts = Buffer.concat([
    u16(2),
    Buffer.from('DFLT'),
    u16(14),
    Buffer.from('latn'),
    u16(14),
    u16(4, 0, 0, 0xffff, 1, 0),
  ]);
  const features = Buffer.concat([u16(1), Buffer.from(feature), u16(8), u16(0, 1, 0)]);
  return Buffer.concat([
    u16(1, 0, 10, 10 + scripts.length, 10 + scripts.length + features.length),
    scripts,
    features,
    lookups,
  ]);
}

/**
 * A `GPOS` table with one `kern` feature: glyph pairs (first * 65536 + second) to the change in
 * the first glyph's advance in font units, as pair positioning format 1. Offsets are 16 bit, so
 * a very large kern table would need extension lookups: it throws instead (the largest of the
 * fonts served has 4,245 pairs, the limit is about 15,000).
 */
export function gposTable(pairs: Map<number, number>): Buffer {
  const byFirst = new Map<number, [number, number][]>();
  for (const [key, value] of [...pairs.entries()].sort((x, y) => x[0] - y[0])) {
    if (value === 0) continue;
    const first = Math.floor(key / 65536);
    byFirst.set(first, [...(byFirst.get(first) ?? []), [key % 65536, value]]);
  }
  const subtables: Buffer[] = [];
  let firsts: number[] = [];
  let size = 0;
  const flush = () => {
    if (!firsts.length) return;
    const head = 10 + 2 * firsts.length;
    const sets = firsts.map((f) => {
      const records = byFirst.get(f)!;
      return Buffer.concat([u16(records.length), ...records.map(([second, v]) => u16(second, v))]);
    });
    const offsets: number[] = [];
    let at = head;
    for (const set of sets) {
      offsets.push(at);
      at += set.length;
    }
    subtables.push(
      Buffer.concat([
        u16(1, at, 0x0004, 0, firsts.length, ...offsets),
        ...sets,
        u16(1, firsts.length, ...firsts),
      ]),
    );
    firsts = [];
    size = 0;
  };
  for (const [first, records] of byFirst) {
    const add = 6 + 4 * records.length;
    if (size + add > 60000) flush();
    firsts.push(first);
    size += add;
  }
  flush();
  const subOffsets: number[] = [];
  let at = 6 + 2 * subtables.length;
  for (const sub of subtables) {
    subOffsets.push(at);
    at += sub.length;
  }
  if (at > 0xffff) throw new Error('kern table too large for one lookup: needs extension lookups');
  return layout(
    'kern',
    Buffer.concat([u16(1, 4), u16(2, 0, subtables.length, ...subOffsets), ...subtables]),
  );
}

/** A `GSUB` table with one `liga` feature: glyph sequences to the glyph that replaces them. */
export function gsubTable(ligatures: { parts: number[]; glyph: number }[]): Buffer {
  const byFirst = new Map<number, { parts: number[]; glyph: number }[]>();
  for (const l of ligatures) byFirst.set(l.parts[0]!, [...(byFirst.get(l.parts[0]!) ?? []), l]);
  const firsts = [...byFirst.keys()].sort((a, b) => a - b);
  const sets = firsts.map((first) => {
    // The longest sequence first: the first that matches wins.
    const list = byFirst.get(first)!.sort((a, b) => b.parts.length - a.parts.length);
    const records = list.map((l) => u16(l.glyph, l.parts.length, ...l.parts.slice(1)));
    const offsets: number[] = [];
    let at = 2 + 2 * list.length;
    for (const r of records) {
      offsets.push(at);
      at += r.length;
    }
    return Buffer.concat([u16(list.length, ...offsets), ...records]);
  });
  const setOffsets: number[] = [];
  let at = 6 + 2 * firsts.length;
  for (const set of sets) {
    setOffsets.push(at);
    at += set.length;
  }
  if (at > 0xffff) throw new Error('ligature table too large');
  const subtable = Buffer.concat([
    u16(1, at, firsts.length, ...setOffsets),
    ...sets,
    u16(1, firsts.length, ...firsts),
  ]);
  return layout('liga', Buffer.concat([u16(1, 4), u16(4, 0, 1, 8), subtable]));
}

/**
 * The font with TeX's kerns and ligatures in place of its own: `GPOS` and `GSUB` replaced by
 * tables made from the `.tfm`, and a legacy `kern` table dropped.
 */
export function withTfmPairs(
  tables: Tables,
  kerns: Map<number, number>,
  ligatures: { parts: number[]; glyph: number }[],
): Tables {
  const next: Tables = new Map(tables);
  for (const tag of ['GPOS', 'GSUB', 'kern']) next.delete(tag);
  if ([...kerns.values()].some((v) => v !== 0)) next.set('GPOS', gposTable(kerns));
  if (ligatures.length) next.set('GSUB', gsubTable(ligatures));
  return next;
}

/** The font with advances replaced for some glyphs (font units): `hmtx` rewritten in full. */
export function withAdvances(tables: Tables, advances: Map<number, number>): Tables {
  const hhea = Buffer.from(tables.get('hhea')!);
  const hmtx = tables.get('hmtx')!;
  const glyphs = tables.get('maxp')!.readUInt16BE(4);
  const long = hhea.readUInt16BE(34);
  const out = Buffer.alloc(4 * glyphs);
  for (let gid = 0; gid < glyphs; gid++) {
    const advance = hmtx.readUInt16BE(4 * Math.min(gid, long - 1));
    const bearing =
      gid < long ? hmtx.readInt16BE(4 * gid + 2) : hmtx.readInt16BE(4 * long + 2 * (gid - long));
    out.writeUInt16BE(advances.get(gid) ?? advance, 4 * gid);
    out.writeInt16BE(bearing, 4 * gid + 2);
  }
  hhea.writeUInt16BE(glyphs, 34);
  const next: Tables = new Map(tables);
  next.set('hhea', hhea);
  next.set('hmtx', out);
  return next;
}

// ---------------------------------------------------------------- names

/** The English names of a font's `name` table by name id (UTF-16 on the Windows platform, else
 * the Macintosh Roman platform read as Latin-1). */
export function readNames(table: Buffer | undefined): Map<number, string> {
  const names = new Map<number, string>();
  if (!table || table.length < 6) return names;
  const count = table.readUInt16BE(2);
  const base = table.readUInt16BE(4);
  for (let i = 0; i < count; i++) {
    const at = 6 + 12 * i;
    if (at + 12 > table.length) break;
    const [platform, , language, id, length, offset] = Array.from({ length: 6 }, (_, k) =>
      table.readUInt16BE(at + 2 * k),
    );
    const raw = table.subarray(base + offset!, base + offset! + length!);
    if (platform === 3 && (language === 0x409 || !names.has(id!))) {
      names.set(id!, Buffer.from(raw).swap16().toString('utf16le'));
    } else if (platform === 1 && language === 0 && !names.has(id!)) {
      names.set(id!, raw.toString('latin1'));
    }
  }
  return names;
}

/** A `name` table of the given names (Windows platform, English, UTF-16). */
export function nameTable(names: Map<number, string>): Buffer {
  const records = [...names.entries()].sort((a, b) => a[0] - b[0]);
  const strings = records.map(([, text]) => Buffer.from(text, 'utf16le').swap16());
  const head = Buffer.alloc(6 + 12 * records.length);
  head.writeUInt16BE(0, 0);
  head.writeUInt16BE(records.length, 2);
  head.writeUInt16BE(head.length, 4);
  let offset = 0;
  records.forEach(([id], i) => {
    const at = 6 + 12 * i;
    head.writeUInt16BE(3, at);
    head.writeUInt16BE(1, at + 2);
    head.writeUInt16BE(0x409, at + 4);
    head.writeUInt16BE(id, at + 6);
    head.writeUInt16BE(strings[i]!.length, at + 8);
    head.writeUInt16BE(offset, at + 10);
    offset += strings[i]!.length;
  });
  return Buffer.concat([head, ...strings]);
}

/** The font under other names. */
export function withNames(tables: Tables, names: Map<number, string>): Tables {
  const next: Tables = new Map(tables);
  next.set('name', nameTable(names));
  return next;
}

// ---------------------------------------------------------------- the plan

/** A glyph of the font a TeX character is drawn with. */
export type FontGlyph = { gid: number; width: number };

export type TexMetrics = {
  /** Glyph index to advance, in font units, for the glyphs whose advance is not TeX's. */
  advances: Map<number, number>;
  /** first * 65536 + second to the kern, in font units. */
  kerns: Map<number, number>;
  ligatures: { parts: number[]; glyph: number }[];
};

/**
 * What to write into a font so that it sets what the `.tfm` says: the glyph each TeX character
 * is drawn with (`glyphOf`), the font's units per em, TeX's `ExtendFont` factor (1 if none) and
 * the size the advances are compared at, in points. An advance within `limit` points of TeX's is
 * left as the font has it.
 */
export function texMetrics(
  tfm: Tfm,
  glyphOf: Map<number, FontGlyph>,
  upm: number,
  { extend = 1, size = tfm.designSize, limit = 0.01 } = {},
): TexMetrics {
  const advances = new Map<number, number>();
  for (const [code, width] of tfm.widths) {
    const glyph = glyphOf.get(code);
    if (glyph && Math.abs(width - (glyph.width / upm) * extend) * size > limit)
      advances.set(glyph.gid, Math.round(width * upm));
  }
  const kerns = new Map<number, number>();
  for (const [key, value] of tfm.kerns) {
    const [a, b] = key.split(' ').map(Number);
    const [ga, gb] = [glyphOf.get(a!), glyphOf.get(b!)];
    if (ga && gb) kerns.set(ga.gid * 65536 + gb.gid, Math.round(value * upm));
  }
  // TeX's ligature steps work on pairs and can chain (f f -> ff, ff i -> ffi); a font wants the
  // whole typed sequence, so each step is unfolded into the characters that lead to it.
  const typed = (c: number, depth = 0): number[][] => {
    const ways: number[][] = [[c]];
    if (depth < 3)
      for (const [key, result] of tfm.ligs) {
        if (result !== c) continue;
        const [a, b] = key.split(' ').map(Number);
        for (const left of typed(a!, depth + 1)) ways.push([...left, b!]);
      }
    return ways;
  };
  const ligatures: { parts: number[]; glyph: number }[] = [];
  const seen = new Set<string>();
  for (const result of new Set(tfm.ligs.values())) {
    const glyph = glyphOf.get(result);
    if (!glyph) continue;
    for (const way of typed(result).filter((w) => w.length > 1)) {
      const parts = way.map((c) => glyphOf.get(c)?.gid);
      if (parts.includes(undefined) || seen.has(parts.join(' '))) continue;
      seen.add(parts.join(' '));
      ligatures.push({ parts: parts as number[], glyph: glyph.gid });
    }
  }
  return { advances, kerns, ligatures };
}

/** A font with the `.tfm`'s advances, kerns and ligatures written in. */
export function withTexMetrics(tables: Tables, metrics: TexMetrics): Tables {
  return withAdvances(withTfmPairs(tables, metrics.kerns, metrics.ligatures), metrics.advances);
}
