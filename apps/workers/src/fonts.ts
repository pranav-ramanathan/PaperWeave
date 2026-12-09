// Pages: the font service's worker half (DESIGN 4.4, owner decision D4). It maps the name of a
// TeX font ("cmr10", "ptmr8r", "ec-lmr10") to the OpenType font that is already in the TeX image
// (Latin Modern for Computer Modern, TeX Gyre Termes, Heros, Cursor and Pagella for Times,
// Helvetica, Courier and Palatino), checks the licence the font file itself states, writes TeX's
// own advances, kerns and ligatures from the font's `.tfm` into it (packages/latex tfm.ts), gives
// it a new name and a notice that it is a modified copy, and packs it as WOFF2.
//
// Nothing is added to the image: the files are read out of it by a command in the sandbox (no
// network, read-only root), as a build is. Only a font whose own notice names a licence that
// allows this is made at all; the fonts under the GPL with an exception for PDF files (URW's
// Type 1 files, CM-Super, txfonts) are not in this table, so they are never served.
//
// Behind the Pages switch (on unless PAGES=0) where it is run; this file only makes fonts.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import zlib, { brotliCompressSync } from 'node:zlib';
import {
  parseTfm,
  readNames,
  readSfnt,
  texMetrics,
  withNames,
  withTexMetrics,
  type FontGlyph,
  type Tables,
} from '@paperweave/latex';
import {
  sharedFont,
  storeSharedFont,
  type BlobStore,
  type Db,
  type StoredFont,
} from '@paperweave/server';
import { sandbox } from './compile.ts';

// ---------------------------------------------------------------- which font

/** The licences a font may be served under, as the font files state them. */
export type WebLicence = 'gust' | 'lppl' | 'ofl';

export type FontSpec = {
  /** The TeX font whose metrics are written in (the `.tfm` pdfTeX read). */
  tex: string;
  /** The CSS family the page names it by: the first name of the families of
   * apps/web/lib/pages/styles.ts. */
  family: string;
  /** The OpenType file in the image. */
  file: string;
  weight: 400 | 700;
  style: 'normal' | 'italic';
  /** The design size, in points. */
  design: number;
  /** Whether this size answers to the family name itself (the 10 point face, or the only one). */
  canonical: boolean;
};

const LM = 'PW Latin Modern';
const LM_MONO = 'PW Latin Modern Mono';
/** Latin Modern's small capitals: a family of their own, as the page asks for them by name
 * (`\textsc`, F27-SMALLCAPS); under the roman's name they would draw its text. */
const LM_CAPS = 'PW Latin Modern Caps';
const TERMES = 'PW TeX Gyre Termes';
const HEROS = 'PW TeX Gyre Heros';
const CURSOR = 'PW TeX Gyre Cursor';
const PAGELLA = 'PW TeX Gyre Pagella';

type Look = { weight: 400 | 700; style: 'normal' | 'italic'; slot: string };
const REGULAR: Look = { weight: 400, style: 'normal', slot: 'regular' };
const BOLD: Look = { weight: 700, style: 'normal', slot: 'bold' };
const ITALIC: Look = { weight: 400, style: 'italic', slot: 'italic' };
const BOLD_ITALIC: Look = { weight: 700, style: 'italic', slot: 'bolditalic' };

/** The PostScript families, by the first letters of their TeX names. */
const PSNFSS: Record<
  string,
  { family: string; file: string; faces: Record<string, [string, Look]> }
> = {
  ptm: {
    family: TERMES,
    file: 'texgyretermes',
    faces: {
      r: ['ptmr8r', REGULAR],
      b: ['ptmb8r', BOLD],
      ri: ['ptmri8r', ITALIC],
      bi: ['ptmbi8r', BOLD_ITALIC],
    },
  },
  phv: {
    family: HEROS,
    file: 'texgyreheros',
    faces: {
      r: ['phvr8r', REGULAR],
      b: ['phvb8r', BOLD],
      ro: ['phvro8r', ITALIC],
      bo: ['phvbo8r', BOLD_ITALIC],
    },
  },
  pcr: {
    family: CURSOR,
    file: 'texgyrecursor',
    faces: {
      r: ['pcrr8r', REGULAR],
      b: ['pcrb8r', BOLD],
      ro: ['pcrro8r', ITALIC],
      bo: ['pcrbo8r', BOLD_ITALIC],
    },
  },
  ppl: {
    family: PAGELLA,
    file: 'texgyrepagella',
    faces: {
      r: ['pplr8r', REGULAR],
      b: ['pplb8r', BOLD],
      ri: ['pplri8r', ITALIC],
      bi: ['pplbi8r', BOLD_ITALIC],
    },
  },
};
/** The URW names of the same fonts, the letter before them in the map files. */
const PSNFSS_PREFIX: Record<string, string> = { utm: 'ptm', uhv: 'phv', ucr: 'pcr', upl: 'ppl' };
/** Slanted and italic are the same face on the page. */
const SLOT: Record<string, string> = { i: 'ri', sl: 'ri', bo: 'bo', ro: 'ro', rc: 'ri' };

/** Latin Modern's files: the family part of the file name, and the faces the TeX codes mean. */
const LM_FACES: Record<string, [string, Look, string?]> = {
  r: ['lmroman', REGULAR],
  bx: ['lmroman', BOLD],
  ti: ['lmroman', ITALIC],
  ri: ['lmroman', ITALIC],
  bxti: ['lmroman', BOLD_ITALIC],
  bxi: ['lmroman', BOLD_ITALIC],
  sl: ['lmromanslant', REGULAR, 'italic'],
  ro: ['lmromanslant', REGULAR, 'italic'],
  csc: ['lmromancaps', REGULAR],
  ss: ['lmsans', REGULAR],
  ssbx: ['lmsans', BOLD],
  ssi: ['lmsans', { weight: 400, style: 'italic', slot: 'oblique' }],
  sso: ['lmsans', { weight: 400, style: 'italic', slot: 'oblique' }],
  tt: ['lmmono', REGULAR],
  itt: ['lmmono', ITALIC],
  tti: ['lmmono', ITALIC],
};

/**
 * The OpenType font that stands for a TeX font, or undefined for one this service does not
 * serve: maths fonts (Pages draws maths with KaTeX), Type 1 only fonts, fonts under licences
 * that do not allow it, and anything else. The answer says nothing of whether the file is in
 * the image or what its notice says: `makeTexFont` checks both.
 */
export function texFontSpec(name: string): FontSpec | undefined {
  const bare = name.replace(/^[A-Z]{6}\+/, '');
  // Computer Modern, and Latin Modern by its TeX names (`ec-lmr10`, `t1-lmbx12`, `lmr10`).
  const cm =
    /^(?:cm|(?:(?:ec|t1|ts1|qx|l7x|ly1|ot1|cs|rm)-)?lm)(r|bx|ti|ri|bxti|bxi|sl|ro|csc|ssbx|ssi|sso|ss|tt|itt|tti)(\d+)$/.exec(
      bare,
    );
  if (cm) {
    const [, code, size] = cm;
    const face = LM_FACES[code!]!;
    const look = face[1];
    const mono = face[0] === 'lmmono';
    const slotName = face[2] === 'italic' ? 'regular' : look.slot;
    const design = Number(size);
    return {
      tex: bare,
      family: mono ? LM_MONO : face[0] === 'lmromancaps' ? LM_CAPS : LM,
      file: `${face[0]}${design}-${slotName}.otf`,
      weight: look.weight,
      style: face[2] === 'italic' ? 'italic' : look.style,
      design,
      canonical: design === 10,
    };
  }
  // The PostScript families through their 8r base: the other encodings of the same font
  // (`ptmr7t`, `ptmr8t`) are virtual fonts over it, and the page maps characters by Unicode.
  const ps = /^(ptm|phv|pcr|ppl|utm|uhv|ucr|upl)(r|b|ri|bi|ro|bo|i|rc)(?:\d[a-z]?|\d+[a-z]*)$/.exec(
    bare,
  );
  if (ps) {
    const key = PSNFSS_PREFIX[ps[1]!] ?? ps[1]!;
    const family = PSNFSS[key]!;
    const slot = SLOT[ps[2]!] ?? ps[2]!;
    const face =
      family.faces[slot] ??
      family.faces[slot === 'i' ? (key === 'phv' || key === 'pcr' ? 'ro' : 'ri') : slot];
    if (!face) return undefined;
    return {
      tex: face[0],
      family: family.family,
      file: `${family.file}-${face[1].slot}.otf`,
      weight: face[1].weight,
      style: face[1].style,
      design: 10,
      canonical: true,
    };
  }
  return undefined;
}

// ---------------------------------------------------------------- licence

/** What a licence line says, if it is one that allows serving a modified copy as a web font. */
function allowed(text: string): WebLicence | undefined {
  if (/\bA?GPL\b|General Public Licen[sc]e/i.test(text) && !/GUST|SIL|Open Font/i.test(text))
    return undefined;
  if (/GUST[- ]Font[- ]Licen[sc]e/i.test(text)) return 'gust';
  if (/SIL[- ](?:Open[- ])?Font[- ]Licen[sc]e|Open[- ]Font[- ]Licen[sc]e|\bOFL\b/i.test(text))
    return 'ofl';
  if (/LaTeX Project Public Licen[sc]e|\bLPPL\b/i.test(text)) return 'lppl';
  return undefined;
}

/**
 * The licence a font file states in its own name table, if it is one that allows serving a
 * modified copy as a web font: the GUST Font License (Latin Modern, TeX Gyre; it is the LPPL's
 * equivalent), the LPPL, the SIL Open Font License. A notice that names the GPL or the AGPL
 * without one of those (URW's files, `nimbus15`, CM-Super, txfonts) is refused, and so is one
 * that says nothing.
 */
export function webLicence(names: Map<number, string>): WebLicence | undefined {
  return allowed([0, 7, 13, 14].map((id) => names.get(id) ?? '').join('\n'));
}

/**
 * The licence the image's own package file gives a font file, when the font states none itself
 * (TeX Gyre Pagella 2.501 has a copyright line and no licence): the Debian copyright file of the
 * package that owns the font, in the paragraph whose `Files:` patterns name it.
 */
export function packageLicence(copyright: string, path: string): WebLicence | undefined {
  for (const paragraph of copyright.split(/\n\s*\n/)) {
    const files = /^Files:\s*([\s\S]*?)^(?=\S)/m.exec(`${paragraph}\nEND`)?.[1];
    const licence = /^License:\s*(.+)$/m.exec(paragraph)?.[1];
    if (!files || !licence) continue;
    const hit = files
      .split(/\s+/)
      .filter(Boolean)
      .some((glob) =>
        new RegExp(
          `(?:^|/)${glob.replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/\*/g, '.*')}$`,
        ).test(path),
      );
    if (hit) return allowed(licence);
  }
  return undefined;
}

// ---------------------------------------------------------------- reading the image

/** Printed by LuaTeX's font loader: `G` lines of glyph index, name, advance, Unicode. */
const DUMP_LUA = String.raw`
local f = fontloader.open(arg[1])
if not f then os.exit(7) end
local t = fontloader.to_table(f)
io.write('U\t', t.units_per_em or 0, '\n')
for gid = 0, (t.glyphmax or 0) - 1 do
  local g = t.glyphs[gid]
  if g then io.write('G\t', gid, '\t', g.name or '', '\t', g.width or 0, '\t', g.unicode or -1, '\n') end
end
fontloader.close(f)
`;

/** One command in the image: what the font needs, written between markers. Names are checked
 * before they reach the shell, so nothing here can be steered by a paper. */
const READ_SH = String.raw`
T="$1"; O="$2"
TFM=$(kpsewhich "$T.tfm") || exit 3
MAP=$(kpsewhich pdftex.map) || exit 4
LINE=$(grep -m1 "^$T[[:space:]]" "$MAP") || exit 4
OTF=$(kpsewhich "$O") || exit 5
echo "@@MAP"; echo "$LINE"
ENC=$(echo "$LINE" | grep -o '<\[\?[^ ]*\.enc' | head -1 | sed 's/<\[\?//')
if [ -n "$ENC" ]; then echo "@@ENC"; cat "$(kpsewhich "$ENC")"; fi
PFB=$(echo "$LINE" | grep -o '<[^ <]*\.pfb' | head -1 | sed 's/<//')
if [ -n "$PFB" ] && [ -z "$ENC" ]; then echo "@@PFB"; head -c 20000 "$(kpsewhich "$PFB")" | tr -c '[:print:][:space:]' ' '; fi
echo "@@PATH"; echo "$OTF"
PKG=$(dpkg -S "$OTF" 2>/dev/null | head -1 | cut -d: -f1)
echo "@@COPYRIGHT"; cat "/usr/share/doc/$PKG/copyright" 2>/dev/null
echo "@@GLYPHLIST"; cat "$(kpsewhich glyphlist.txt)"
echo "@@TFM"; base64 -w0 "$TFM"; echo
echo "@@OTF"; base64 -w0 "$OTF"; echo
echo "@@DUMP"; texlua /work/dump.lua "$OTF"
echo "@@END"
`;

type Read = {
  tfm: Uint8Array;
  otf: Uint8Array;
  map: string;
  path: string;
  copyright: string;
  enc?: string[];
  builtin?: Map<number, string>;
  glyphlist: Map<string, number>;
  upm: number;
  glyphs: { gid: number; name: string; width: number; unicode: number }[];
};

const SAFE_TEX = /^[A-Za-z0-9-]{1,40}$/;
const SAFE_FILE = /^[a-z0-9-]{1,60}\.otf$/;

function sections(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of text.split(/^@@/m).slice(1)) {
    const at = part.indexOf('\n');
    out.set(part.slice(0, at), part.slice(at + 1));
  }
  return out;
}

/** The glyph names of an encoding file (`/name` entries of its one array). */
export function parseEnc(text: string): string[] {
  const body = text.replace(/%.*$/gm, '');
  const inside = /\[([\s\S]*?)\]/.exec(body)?.[1] ?? '';
  return [...inside.matchAll(/\/(\S+?)(?=[\s/]|$)/g)].map((m) => m[1]!);
}

/** The Unicode value an Adobe glyph name stands for: the glyph list, then `uniXXXX`, `uXXXX`. */
function unicodeOfName(name: string, list: Map<string, number>): number | undefined {
  const listed = list.get(name);
  if (listed !== undefined) return listed;
  const uni = /^uni([0-9A-F]{4})$/.exec(name) ?? /^u([0-9A-F]{4,6})$/.exec(name);
  return uni ? parseInt(uni[1]!, 16) : undefined;
}

async function readFromImage(tex: string, file: string): Promise<Read> {
  if (!SAFE_TEX.test(tex) || !SAFE_FILE.test(file)) throw new Error('no such font');
  const dir = mkdtempSync(join(tmpdir(), 'paperweave-font-'));
  try {
    writeFileSync(join(dir, 'dump.lua'), DUMP_LUA);
    writeFileSync(join(dir, 'read.sh'), READ_SH);
    const { code, output } = await sandbox(dir, ['sh', '/work/read.sh', tex, file], 120);
    if (code === 3) throw new Error(`the image has no ${tex}.tfm`);
    if (code === 4) throw new Error(`the image's font map has no ${tex}`);
    if (code === 5) throw new Error(`the image has no ${file}`);
    const parts = sections(output);
    if (code !== 0 || !parts.has('END')) throw new Error(`reading ${tex} in the image failed`);
    const dump = (parts.get('DUMP') ?? '').split('\n');
    const glyphs = dump
      .filter((l) => l.startsWith('G\t'))
      .map((l) => l.split('\t'))
      .map((a) => ({ gid: Number(a[1]), name: a[2]!, width: Number(a[3]), unicode: Number(a[4]) }));
    const upm = Number(dump.find((l) => l.startsWith('U\t'))?.split('\t')[1] ?? 0);
    if (!upm || !glyphs.length) throw new Error(`${file} could not be read`);
    const glyphlist = new Map<string, number>();
    for (const line of (parts.get('GLYPHLIST') ?? '').split('\n')) {
      const m = /^([^#;]+);([0-9A-F]{4,6})(?:\s|$)/.exec(line);
      if (m && !glyphlist.has(m[1]!)) glyphlist.set(m[1]!, parseInt(m[2]!, 16));
    }
    const pfb = parts.get('PFB');
    let builtin: Map<number, string> | undefined;
    if (pfb) {
      const head = pfb.split('eexec')[0]!;
      builtin = new Map(
        [...head.matchAll(/dup\s*(\d+)\s*\/([^\s/]+)\s*put/g)].map((m) => [Number(m[1]), m[2]!]),
      );
    }
    return {
      tfm: Buffer.from(parts.get('TFM')!.trim(), 'base64'),
      otf: Buffer.from(parts.get('OTF')!.trim(), 'base64'),
      map: (parts.get('MAP') ?? '').trim(),
      path: (parts.get('PATH') ?? '').trim(),
      copyright: parts.get('COPYRIGHT') ?? '',
      enc: parts.has('ENC') ? parseEnc(parts.get('ENC')!) : undefined,
      builtin,
      glyphlist,
      upm,
      glyphs,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- WOFF2

const KNOWN_TAGS = (
  'cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx ' +
  'kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix ' +
  'acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak ' +
  'Zapf Silf Glat Gloc Feat Sill'
)
  .match(/.{4} ?/g)!
  .map((t) => t.slice(0, 4));

function base128(n: number): number[] {
  const out = [n & 0x7f];
  for (n >>>= 7; n > 0; n >>>= 7) out.unshift((n & 0x7f) | 0x80);
  return out;
}

/** WOFF2 with no table transforms: a header, a directory and one Brotli stream. Brotli is in
 * Node, and the format allows `glyf` and `loca` to go untransformed, so this is the whole tool. */
export function woff2(flavor: number, tables: Tables): Buffer {
  const order = [...tables.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (tables.has('loca') && tables.has('glyf')) {
    order.splice(order.indexOf('loca'), 1);
    order.splice(order.indexOf('glyf') + 1, 0, 'loca');
  }
  const directory: number[] = [];
  const parts: Buffer[] = [];
  let sfntSize = 12 + 16 * order.length;
  for (const tag of order) {
    let table = tables.get(tag)!;
    if (tag === 'head') {
      table = Buffer.from(table);
      table.writeUInt16BE(table.readUInt16BE(16) | 0x0800, 16);
    }
    const known = KNOWN_TAGS.indexOf(tag);
    const untransformed = tag === 'glyf' || tag === 'loca' ? 0xc0 : 0;
    directory.push((known < 0 ? 63 : known) | untransformed);
    if (known < 0) directory.push(...Buffer.from(tag, 'latin1'));
    directory.push(...base128(table.length));
    parts.push(table);
    sfntSize += (table.length + 3) & ~3;
  }
  const compressed = brotliCompressSync(Buffer.concat(parts), {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_FONT,
    },
  });
  const header = Buffer.alloc(48);
  const length = 48 + directory.length + compressed.length;
  header.write('wOF2', 0, 'latin1');
  header.writeUInt32BE(flavor, 4);
  header.writeUInt32BE((length + 3) & ~3, 8);
  header.writeUInt16BE(order.length, 12);
  header.writeUInt32BE(sfntSize, 16);
  header.writeUInt32BE(compressed.length, 20);
  header.writeUInt16BE(1, 24);
  return Buffer.concat([
    header,
    Buffer.from(directory),
    compressed,
    Buffer.alloc(((length + 3) & ~3) - length),
  ]);
}

// ---------------------------------------------------------------- making a font

/** Names the Type 1 files use for glyphs the OpenType files name by code point. */
const ALIASES: Record<string, number> = { Germandbls: 0x1e9e, visiblespace: 0x2423 };

export type MadeFont = {
  spec: FontSpec;
  /** The WOFF2 file. */
  woff2: Buffer;
  licence: WebLicence;
  /** Where the licence was read: the font's own name table, or the image's package file. */
  licenceSource: 'font' | 'package';
  /** The notice the original file carries, kept in the copy. */
  notice: string;
  /** What was written in: the characters TeX has and the font has, and the counts. */
  report: {
    chars: number;
    mapped: number;
    missing: string[];
    advances: number;
    kerns: number;
    ligatures: number;
    /** The largest advance difference left, in points at the design size. */
    maxAdvanceDiffPt: number;
  };
};

/** Why a font was not made: it is not one this service serves, or its licence does not allow it. */
export class FontRefused extends Error {}

/** The name table of a served copy: new names, the original's copyright and licence kept, and a
 * notice that says what was changed and where the original is (GUST request, LPPL 6b and 6d). */
function copyNames(spec: FontSpec, original: Map<number, string>): Map<number, string> {
  const style = `${spec.weight === 700 ? 'Bold' : 'Regular'}${spec.style === 'italic' ? ' Italic' : ''}`;
  const family = cssFamily(spec);
  const names = new Map<number, string>();
  names.set(0, original.get(0) ?? '');
  names.set(1, family);
  names.set(2, style.replace('Regular Italic', 'Italic'));
  names.set(3, `PW ${spec.tex} ${spec.file}`);
  names.set(4, `${family} ${style}`);
  names.set(5, 'Version 1.0');
  names.set(6, `PW-${spec.tex.replace(/[^A-Za-z0-9]/g, '')}`);
  names.set(
    10,
    `Modified copy of ${spec.file} from the TeX Live fonts in the TeX image, made for PaperWeave. ` +
      `Changed: packed as WOFF2; advance widths, kerns and ligatures replaced by those of ${spec.tex}.tfm; renamed. ` +
      `The original, complete and unmodified, is in TeX Live (https://tug.org/texlive/).`,
  );
  const licence = original.get(13);
  if (licence) names.set(13, licence);
  const url = original.get(14);
  if (url) names.set(14, url);
  return names;
}

/**
 * Make the web font for one TeX font, from files in the image. Throws `FontRefused` for a font
 * that is not served or whose notice does not name a licence that allows it, and an `Error` when
 * the image cannot be read.
 */
export async function makeTexFont(texName: string): Promise<MadeFont> {
  const spec = texFontSpec(texName);
  if (!spec) throw new FontRefused(`${texName} is not a font this service serves`);
  const read = await readFromImage(spec.tex, spec.file);
  const sfnt = readSfnt(read.otf);
  const names = readNames(sfnt.tables.get('name'));
  const own = webLicence(names);
  const licence = own ?? packageLicence(read.copyright, read.path);
  if (!licence)
    throw new FontRefused(
      `${spec.file} does not state a licence that allows serving it: "${(names.get(0) ?? '').slice(0, 120)}"`,
    );

  const tfm = parseTfm(read.tfm);
  // A map entry that stretches or slants the font is not one of ours: the table never names one.
  if (/ExtendFont|SlantFont/.test(read.map))
    throw new FontRefused(`${spec.tex} is stretched or slanted by the font map`);
  const codeNames: (string | undefined)[] = read.enc
    ? read.enc
    : Array.from({ length: 256 }, (_, code) => read.builtin?.get(code));
  const byName = new Map(read.glyphs.map((g) => [g.name, g]));
  const byUnicode = new Map<number, (typeof read.glyphs)[number]>();
  for (const g of read.glyphs)
    if (g.unicode >= 0 && !byUnicode.has(g.unicode)) byUnicode.set(g.unicode, g);

  const glyphOf = new Map<number, FontGlyph>();
  const missing: string[] = [];
  let chars = 0;
  for (const code of tfm.widths.keys()) {
    const glyphName = codeNames[code];
    if (!glyphName || glyphName === '.notdef') continue;
    chars++;
    const unicode = unicodeOfName(glyphName, read.glyphlist) ?? ALIASES[glyphName];
    const glyph =
      byName.get(glyphName) ?? (unicode !== undefined ? byUnicode.get(unicode) : undefined);
    if (glyph) glyphOf.set(code, { gid: glyph.gid, width: glyph.width });
    else missing.push(glyphName);
  }
  if (glyphOf.size === 0)
    throw new FontRefused(
      `no character of ${spec.tex} could be matched to a glyph of ${spec.file}`,
    );

  const metrics = texMetrics(tfm, glyphOf, read.upm, { size: spec.design });
  let tables: Tables = withTexMetrics(sfnt.tables, metrics);
  tables = withNames(tables, copyNames(spec, names));
  let maxAdvanceDiffPt = 0;
  for (const [code, glyph] of glyphOf) {
    const now = metrics.advances.get(glyph.gid) ?? glyph.width;
    const tex = tfm.widths.get(code)!;
    maxAdvanceDiffPt = Math.max(maxAdvanceDiffPt, Math.abs(now / read.upm - tex) * spec.design);
  }
  return {
    spec,
    woff2: woff2(sfnt.flavor, tables),
    licence,
    licenceSource: own ? 'font' : 'package',
    notice: names.get(0) ?? '',
    report: {
      chars,
      mapped: glyphOf.size,
      missing,
      advances: metrics.advances.size,
      kerns: metrics.kerns.size,
      ligatures: metrics.ligatures.length,
      maxAdvanceDiffPt,
    },
  };
}

/** The CSS family a served copy answers to: the family itself for the canonical size, else its
 * own name ("PW cmr12"), so the page can ask for exactly the size TeX used. */
export const cssFamily = (spec: FontSpec) => (spec.canonical ? spec.family : `PW ${spec.tex}`);

/**
 * The stored web font for a TeX font name, made from the image and stored by content hash if it
 * is not stored yet. The same TeX font is made once for every paper. Null for a font this
 * service does not serve (maths fonts, Type 1 only fonts, a licence that does not allow it): the
 * page then draws it with the family's stand-in and says "approximate fonts". Throws only when
 * the image cannot be read.
 */
export async function ensureTexFont(
  db: Db,
  store: BlobStore,
  texName: string,
): Promise<StoredFont | null> {
  const spec = texFontSpec(texName);
  if (!spec) return null;
  const have = await sharedFont(db, spec.tex);
  if (have) return have;
  try {
    const made = await makeTexFont(texName);
    return await storeSharedFont(
      db,
      store,
      {
        texName: spec.tex,
        family: cssFamily(spec),
        weight: spec.weight,
        style: spec.style,
        designSize: spec.design,
        licence: made.licence,
        licenceSource: made.licenceSource,
        sourceFile: spec.file,
        notice: made.notice,
      },
      made.woff2,
    );
  } catch (err) {
    if (err instanceof FontRefused) return null;
    throw err;
  }
}
