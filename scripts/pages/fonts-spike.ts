// Pages spike P03: can the fonts TeX used be served as web fonts, with TeX's widths and kerns?
//
//   node scripts/pages/fonts-spike.ts [--work <dir>] [--reuse] [--image <name>] [--no-browser]
//
// What it does, with only what the TeX image and this repository already hold:
//   1. builds every fixture and corpus paper in the TeX image (no network) and reads which font
//      files each PDF embeds (the end of the log; pdf.js for XeLaTeX);
//   2. reads every embedded Type 1 font and every OpenType file in the image with LuaTeX's font
//      loader (`texlua`), the map file and encodings pdfTeX used, and `tftopl` of every `.tfm`;
//   3. says, per font file, whether the image already holds it as OpenType (the same font, or a
//      twin family), and checks each character's advance against the `.tfm`;
//   4. wraps the OpenType file as WOFF2 (Brotli from Node, no other tool), loads it in Chromium
//      and measures advances, kerns and ligatures there against the `.tfm`: as the file is, and
//      with TeX's own advances, kerns and ligatures written into the font;
//   5. converts Type 1 fonts that have no OpenType in the image (pdfTeX embeds the whole font,
//      pdf.js converts the font program; this script gives it code points, the Type 1 file's
//      advances and TeX's kerns) and measures them the same way.
//
// It writes `results.json` and `tables.md` into the work folder; docs/pages-spike-fonts.md is
// written from those. Nothing is installed or downloaded and no file of the repository is changed.
/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  chmodSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { brotliCompressSync, constants as zlib } from 'node:zlib';

const args = process.argv.slice(2);
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const IMAGE = option('--image') ?? process.env.PAPERWEAVE_TEX_IMAGE ?? 'pw-probe165-tex';
const WORK = resolve(option('--work') ?? join(tmpdir(), 'pw-fonts-spike'));
const REUSE = args.includes('--reuse');
const BROWSER = !args.includes('--no-browser');
/** The size the done test is stated at: 0.01 pt at 10 pt is one unit of a 1000-unit em. */
const SIZE = 10;
const LIMIT = 0.01;

const corpus = JSON.parse(readFileSync('research/pdf-edit/corpus.json', 'utf8'));
const corpus2 = JSON.parse(readFileSync('research/pdf-edit/corpus2.json', 'utf8'));
type Paper = { name: string; dir: string; root: string; engine: string };
const papers: Paper[] = [
  ...corpus.papers,
  ...corpus.heldOut.map((name: string) => ({
    dir: `fixtures/${name}`,
    rootFile: `fixtures/${name}/main.tex`,
    engine: 'pdflatex',
  })),
  ...corpus2.papers,
].map((p: any) => ({
  name: basename(p.dir),
  dir: p.dir,
  root: basename(p.rootFile),
  engine: p.engine,
}));

// ---------------------------------------------------------------- the TeX image

/** One command in the TeX image: no network, the work folder read-only at /w. */
function inImage(script: string, mount = WORK, writable = false): string {
  const r = spawnSync(
    'docker',
    [
      ...['run', '--rm', '--network', 'none', '-v', `${mount}:/w${writable ? '' : ':ro'}`],
      ...['-w', '/w', IMAGE, 'sh', '-c', script],
    ],
    { encoding: 'latin1', maxBuffer: 1 << 30 },
  );
  if (r.status !== 0 && !r.stdout) throw Error(`docker: ${r.stderr.slice(-2000)}`);
  return r.stdout;
}

function cached(name: string, make: () => string): string {
  const path = join(WORK, name);
  if (REUSE && existsSync(path)) return readFileSync(path, 'latin1');
  const text = make();
  writeFileSync(path, text, 'latin1');
  return text;
}

async function buildAll(): Promise<void> {
  const queue = [...papers];
  const one = async (): Promise<void> => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      const out = join(WORK, 'build', p.name);
      const pdf = join(out, p.root.replace(/\.tex$/, '.pdf'));
      if (REUSE && existsSync(pdf)) continue;
      rmSync(out, { recursive: true, force: true });
      cpSync(p.dir, out, { recursive: true });
      spawnSync('chmod', ['-R', 'a+rwX', out]);
      const engine = p.engine === 'xelatex' ? '-xelatex' : '-pdf';
      const code = await new Promise<number | null>((done) =>
        spawn(
          'docker',
          [
            ...['run', '--rm', '--network', 'none', '-v', `${out}:/work`, '-w', '/work', IMAGE],
            ...['timeout', '-s', 'KILL', '300', 'latexmk', '-norc', engine, '-no-shell-escape'],
            ...['-interaction=nonstopmode', '-recorder', `./${p.root}`],
          ],
          { stdio: 'ignore' },
        ).on('close', done),
      );
      if (!existsSync(pdf)) throw Error(`${p.name} did not build (exit ${code})`);
      console.error(`built ${p.name}`);
    }
  };
  await Promise.all([one(), one(), one(), one()]);
}

/** Font files the PDF embeds (pdfTeX names each one at the end of its log) and the `.tfm`s read. */
function fontsOf(p: Paper): { embedded: string[]; tfms: string[] } {
  const dir = join(WORK, 'build', p.name);
  const stem = p.root.replace(/\.tex$/, '');
  const log = readFileSync(join(dir, `${stem}.log`), 'latin1').replace(/\n/g, '');
  const embedded = [...log.matchAll(/<([^<>{}]*\.(?:pfb|\d+pk|ttf|otf))>/g)].map((m) => m[1]);
  const fls = readFileSync(join(dir, `${stem}.fls`), 'latin1');
  const tfms = [...fls.matchAll(/^INPUT .*\/([^/]+)\.tfm$/gm)].map((m) => m[1]);
  return { embedded: [...new Set(embedded)].sort(), tfms: [...new Set(tfms)].sort() };
}

/** Every font the PDF itself holds, read as the worker reads a PDF. XeLaTeX names no font file in
 * its log, and fonts inside included figures (PDF pictures) appear only here. */
async function pdfFontNames(pdfPath: string): Promise<string[]> {
  const pdfjs = await import('../../apps/web/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(readFileSync(pdfPath)),
    fontExtraProperties: true,
    useSystemFonts: false,
    verbosity: 0,
  }).promise;
  const names = new Set<string>();
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    await page.getOperatorList();
    const text = await page.getTextContent();
    for (const id of new Set<string>(text.items.map((i: any) => i.fontName))) {
      if (!id) continue;
      try {
        const font = page.commonObjs.get(id) as any;
        if (font?.name)
          names.add(
            `${font.name.replace(/^[A-Z]{6}\+/, '')} (${font.isType3Font ? 'Type3' : font.type})`,
          );
      } catch {
        // A font the page names but never draws with.
      }
    }
  }
  await doc.loadingTask.destroy();
  return [...names].sort();
}

// ---------------------------------------------------------------- reading fonts with texlua

/** Printed by LuaTeX's font loader for each file: F (the font), E (a Type 1 font's own encoding),
 * G (a glyph: index, name, advance, Unicode). */
const DUMP_LUA = String.raw`
local function clean(s) return (tostring(s or ''):gsub('[%c]', ' ')) end
for i = 1, #arg do
  local path = arg[i]
  local f = fontloader.open(path)
  if not f then io.write('F\t', path, '\tERROR\n') else
    local t = fontloader.to_table(f)
    local licence = ''
    for _, n in ipairs(t.names or {}) do
      if n.lang and n.lang:match('English') and n.names then
        licence = (n.names.license or '') .. ' ' .. (n.names.licenseurl or '')
      end
    end
    local pairs_, classes = 0, 0
    for _, l in ipairs(t.gpos or {}) do
      if l.type == 'gpos_pair' then
        for _, s in ipairs(l.subtables or {}) do
          if s.kernclass then classes = classes + 1 else pairs_ = pairs_ + 1 end
        end
      end
    end
    io.write('F\t', path, '\t', clean(t.fontname), '\t', clean(t.familyname), '\t', t.units_per_em or 0,
      '\t', t.italicangle or 0, '\t', clean(t.copyright), '\t', clean(licence), '\t', pairs_, '\t', classes, '\n')
    if path:match('%.pfb$') then
      local h = io.open(path, 'rb'); local head = h:read(20000) or ''; h:close()
      head = head:match('^(.-)eexec') or head
      if head:match('/Encoding%s+StandardEncoding') then io.write('E\tstandard\n') end
      for code, name in head:gmatch('dup%s*(%d+)%s*/([^%s/]+)%s*put') do io.write('E\t', code, '\t', name, '\n') end
    end
    local last = (t.glyphmax or 0) - 1
    for gid = 0, last do
      local g = t.glyphs[gid]
      if g then io.write('G\t', gid, '\t', g.name or '', '\t', g.width or 0, '\t', g.unicode or -1, '\n') end
    end
    fontloader.close(f)
  end
end
`;

type Glyph = { gid: number; name: string; width: number; unicode: number };
type FontFile = {
  path: string;
  psName: string;
  family: string;
  upm: number;
  italic: number;
  notice: string;
  licence: string;
  pairLookups: number;
  classLookups: number;
  builtin: Map<number, string> | 'standard' | null;
  glyphs: Glyph[];
  byName: Map<string, Glyph>;
  byUnicode: Map<number, Glyph>;
};

function parseDump(text: string): FontFile[] {
  const fonts: FontFile[] = [];
  let cur: FontFile | undefined;
  for (const line of text.split('\n')) {
    const a = line.split('\t');
    if (a[0] === 'F' && a[2] !== 'ERROR') {
      cur = {
        path: a[1],
        psName: a[2],
        family: a[3],
        upm: Number(a[4]) || 1000,
        italic: Number(a[5]),
        notice: a[6] ?? '',
        licence: (a[7] ?? '').trim(),
        pairLookups: Number(a[8]),
        classLookups: Number(a[9]),
        builtin: null,
        glyphs: [],
        byName: new Map(),
        byUnicode: new Map(),
      };
      fonts.push(cur);
    } else if (a[0] === 'E' && cur) {
      if (a[1] === 'standard') cur.builtin = 'standard';
      else {
        if (!(cur.builtin instanceof Map)) cur.builtin = new Map();
        cur.builtin.set(Number(a[1]), a[2]);
      }
    } else if (a[0] === 'G' && cur) {
      const g = { gid: Number(a[1]), name: a[2], width: Number(a[3]), unicode: Number(a[4]) };
      cur.glyphs.push(g);
      cur.byName.set(g.name, g);
      if (g.unicode >= 0 && !cur.byUnicode.has(g.unicode)) cur.byUnicode.set(g.unicode, g);
    }
  }
  return fonts;
}

// ---------------------------------------------------------------- map, encodings, tfm

type MapEntry = {
  tfm: string;
  psName: string;
  enc?: string;
  file?: string;
  extend: number;
  slant: number;
};
function parseMap(text: string): Map<string, MapEntry> {
  const entries = new Map<string, MapEntry>();
  for (const line of text.split('\n')) {
    if (!line.trim() || /^[%*#;]/.test(line)) continue;
    const special = /"([^"]*)"/.exec(line)?.[1] ?? '';
    const rest = line.replace(/"[^"]*"/g, ' ');
    const words = rest.trim().split(/\s+/);
    const entry: MapEntry = { tfm: words[0], psName: words[1] ?? '', extend: 1, slant: 0 };
    for (const m of rest.matchAll(/<{1,2}\[?\s*(\S+)/g)) {
      if (/\.enc$/.test(m[1])) entry.enc = m[1];
      else entry.file = m[1];
    }
    entry.extend = Number(/([\d.-]+)\s+ExtendFont/.exec(special)?.[1] ?? 1);
    entry.slant = Number(/([\d.-]+)\s+SlantFont/.exec(special)?.[1] ?? 0);
    if (!entries.has(entry.tfm)) entries.set(entry.tfm, entry);
  }
  return entries;
}

function parseEnc(text: string): string[] {
  const body = text.replace(/%.*$/gm, '');
  const inside = /\[([\s\S]*?)\]/.exec(body)?.[1] ?? '';
  return [...inside.matchAll(/\/(\S+?)(?=[\s/]|$)/g)].map((m) => m[1]);
}

type Tfm = {
  designSize: number;
  widths: Map<number, number>;
  /** "left right" (character codes) to the kern, in units of the design size. */
  kerns: Map<string, number>;
  /** "left right" to the character that replaces the pair; -1 for the rarer kinds of ligature
   * step that keep one of the two characters. */
  ligs: Map<string, number>;
};
/** `tftopl`'s property list: widths and the lig/kern programs, in units of the design size. */
function parsePl(text: string): Tfm {
  const code = (kind: string, value: string) =>
    kind === 'C' ? value.charCodeAt(0) : kind === 'O' ? parseInt(value, 8) : Number(value);
  const tfm: Tfm = { designSize: 10, widths: new Map(), kerns: new Map(), ligs: new Map() };
  tfm.designSize = Number(/\(DESIGNSIZE R ([\d.]+)\)/.exec(text)?.[1] ?? 10);
  for (const m of text.matchAll(
    /^\(CHARACTER ([COD]) (\S+)\n(?: {3}.*\n)*? {3}\(CHARWD R ([-\d.]+)\)/gm,
  ))
    tfm.widths.set(code(m[1], m[2]), Number(m[3]));
  for (const c of text.matchAll(/^\(CHARACTER ([COD]) (\S+)$/gm))
    if (!tfm.widths.has(code(c[1], c[2]))) tfm.widths.set(code(c[1], c[2]), 0);
  const table = /^\(LIGTABLE\n([\s\S]*?)^ {3}\)$/m.exec(text)?.[1] ?? '';
  let labels: number[] = [];
  let open = true;
  for (const line of table.split('\n')) {
    const label = /^\s*\(LABEL ([COD]) (\S+)\)/.exec(line);
    const kern = /^\s*\(KRN ([COD]) (\S+) R ([-\d.]+)\)/.exec(line);
    const lig = /^\s*\((\/?LIG\/?>{0,2}) ([COD]) (\S+) ([COD]) ([^\s)]+)\)/.exec(line);
    if (label) {
      if (!open) labels = [];
      open = true;
      labels.push(code(label[1], label[2]));
    } else if (kern) {
      open = false;
      for (const l of labels) {
        const key = `${l} ${code(kern[1], kern[2])}`;
        if (!tfm.kerns.has(key) && !tfm.ligs.has(key)) tfm.kerns.set(key, Number(kern[3]));
      }
    } else if (lig) {
      open = false;
      for (const l of labels) {
        const key = `${l} ${code(lig[2], lig[3])}`;
        if (!tfm.kerns.has(key) && !tfm.ligs.has(key))
          tfm.ligs.set(key, lig[1] === 'LIG' ? code(lig[4], lig[5]) : -1);
      }
    } else if (/\(STOP\)/.test(line)) {
      labels = [];
      open = true;
    }
  }
  return tfm;
}

// ---------------------------------------------------------------- which OpenType file, if any

/** Maths fonts: Pages draws maths with KaTeX, so these are never typed in. */
const MATHS =
  /^(cmmi|cmsy|cmex|cmmib|cmbsy|msam|msbm|eu[frsb]m|stmary|lmmi|lmsy|lmex|lmmib|lmbsy|NewTXMI|txsy|txex|txmia|LibertineMath)/;

type Family = { family: string; licence: string; twin?: (stem: string) => string | undefined };
const cmTwin = (prefix: string, style: string) => (stem: string) =>
  `${prefix}${/\d+$/.exec(stem)?.[0]}-${style}.otf`;
const FAMILIES: [RegExp, Family][] = [
  [
    /^cmr\d/,
    { family: 'Computer Modern (text)', licence: 'ofl-ams', twin: cmTwin('lmroman', 'regular') },
  ],
  [
    /^cmbx\d/,
    { family: 'Computer Modern (text)', licence: 'ofl-ams', twin: cmTwin('lmroman', 'bold') },
  ],
  [
    /^cmti\d/,
    { family: 'Computer Modern (text)', licence: 'ofl-ams', twin: cmTwin('lmroman', 'italic') },
  ],
  [
    /^cmsl\d/,
    {
      family: 'Computer Modern (text)',
      licence: 'ofl-ams',
      twin: cmTwin('lmromanslant', 'regular'),
    },
  ],
  [
    /^cmcsc\d/,
    {
      family: 'Computer Modern (text)',
      licence: 'ofl-ams',
      twin: cmTwin('lmromancaps', 'regular'),
    },
  ],
  [
    /^cmss\d/,
    { family: 'Computer Modern (text)', licence: 'ofl-ams', twin: cmTwin('lmsans', 'regular') },
  ],
  [
    /^cmssi\d/,
    { family: 'Computer Modern (text)', licence: 'ofl-ams', twin: cmTwin('lmsans', 'oblique') },
  ],
  [
    /^cmssbx\d/,
    { family: 'Computer Modern (text)', licence: 'ofl-ams', twin: cmTwin('lmsans', 'bold') },
  ],
  [
    /^cmtt\d/,
    { family: 'Computer Modern (text)', licence: 'ofl-ams', twin: cmTwin('lmmono', 'regular') },
  ],
  [/^(cm|ms|eu)/, { family: 'Computer Modern and AMS (maths)', licence: 'ofl-ams' }],
  [/^stmary/, { family: 'St Mary Road (maths)', licence: 'stmary' }],
  [/^lm(r|bx|ri|ss|tt|tk|tti|csc|sl|bxi|ro|so)/, { family: 'Latin Modern (text)', licence: 'gfl' }],
  [/^lm/, { family: 'Latin Modern (maths)', licence: 'gfl' }],
  [
    /^utmr8a/,
    {
      family: 'URW Nimbus Roman (Times)',
      licence: 'urw-gpl',
      twin: () => 'texgyretermes-regular.otf',
    },
  ],
  [
    /^utmb8a/,
    {
      family: 'URW Nimbus Roman (Times)',
      licence: 'urw-gpl',
      twin: () => 'texgyretermes-bold.otf',
    },
  ],
  [
    /^utmri8a/,
    {
      family: 'URW Nimbus Roman (Times)',
      licence: 'urw-gpl',
      twin: () => 'texgyretermes-italic.otf',
    },
  ],
  [
    /^utmbi8a/,
    {
      family: 'URW Nimbus Roman (Times)',
      licence: 'urw-gpl',
      twin: () => 'texgyretermes-bolditalic.otf',
    },
  ],
  [
    /^ucrr8a/,
    {
      family: 'URW Nimbus Mono (Courier)',
      licence: 'urw-gpl',
      twin: () => 'texgyrecursor-regular.otf',
    },
  ],
  [
    /^ucrb8a/,
    {
      family: 'URW Nimbus Mono (Courier)',
      licence: 'urw-gpl',
      twin: () => 'texgyrecursor-bold.otf',
    },
  ],
  [
    /^ucrro8a/,
    {
      family: 'URW Nimbus Mono (Courier)',
      licence: 'urw-gpl',
      twin: () => 'texgyrecursor-italic.otf',
    },
  ],
  [
    /^ucrbo8a/,
    {
      family: 'URW Nimbus Mono (Courier)',
      licence: 'urw-gpl',
      twin: () => 'texgyrecursor-bolditalic.otf',
    },
  ],
  [
    /^uhvr8a/,
    {
      family: 'URW Nimbus Sans (Helvetica)',
      licence: 'urw-gpl',
      twin: () => 'texgyreheros-regular.otf',
    },
  ],
  [
    /^uhvb8a/,
    {
      family: 'URW Nimbus Sans (Helvetica)',
      licence: 'urw-gpl',
      twin: () => 'texgyreheros-bold.otf',
    },
  ],
  [
    /^uplr8a/,
    {
      family: 'URW Palladio (Palatino)',
      licence: 'urw-gpl',
      twin: () => 'texgyrepagella-regular.otf',
    },
  ],
  [
    /^uplb8a/,
    {
      family: 'URW Palladio (Palatino)',
      licence: 'urw-gpl',
      twin: () => 'texgyrepagella-bold.otf',
    },
  ],
  [/^uzdr/, { family: 'URW Dingbats', licence: 'urw-gpl' }],
  [/^q(hv|tm|cr|pl|bk|ag|cs|zc)/, { family: 'TeX Gyre', licence: 'gfl' }],
  [/^ztm/, { family: 'newtx text (TeX Gyre Termes X)', licence: 'gfl-newtx' }],
  [/^(NewTXMI|txmia|txex|txsy)/, { family: 'newtx and txfonts (maths)', licence: 'gpl-tx' }],
  [/^txtt/, { family: 'txfonts typewriter', licence: 'gpl-tx' }],
  [/^LibertineMath/, { family: 'newtx Libertine maths', licence: 'libertine-math' }],
  [/^Lin(Libertine|Biolinum)/, { family: 'Linux Libertine and Biolinum', licence: 'libertine' }],
  [/^Inconsolata/, { family: 'Inconsolata (zi4)', licence: 'ofl-inconsolata' }],
  [/^sf[a-z]{2}\d{4}/, { family: 'CM-Super', licence: 'gpl-cmsuper' }],
];
/** Licences this spike recommends not to convert and share on (GPL with an exception that covers
 * PostScript and PDF only): the owner's call, see docs/pages-spike-fonts.md. */
const HELD_BACK = new Set(['urw-gpl', 'gpl-cmsuper', 'gpl-tx']);
const familyOf = (stem: string): Family =>
  FAMILIES.find(([pattern]) => pattern.test(stem))?.[1] ?? { family: 'other', licence: 'unknown' };

// ---------------------------------------------------------------- sfnt and WOFF2

type Tables = Map<string, Buffer>;
function readSfnt(data: Buffer): { flavor: number; tables: Tables } {
  const tables: Tables = new Map();
  const count = data.readUInt16BE(4);
  for (let i = 0; i < count; i++) {
    const at = 12 + 16 * i;
    const tag = data.toString('latin1', at, at + 4);
    const offset = data.readUInt32BE(at + 8);
    tables.set(tag, data.subarray(offset, offset + data.readUInt32BE(at + 12)));
  }
  return { flavor: data.readUInt32BE(0), tables };
}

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

/** WOFF2 with no table transforms: a header, a directory and one Brotli stream. This is the whole
 * "tool": Brotli is in Node, and the format allows `glyf` and `loca` to go untransformed. */
function woff2(flavor: number, tables: Tables): Buffer {
  const order = [...tables.keys()].sort((a, b) =>
    a === 'loca' ? (b === 'glyf' ? 1 : 0) : a < b ? -1 : a > b ? 1 : 0,
  );
  if (tables.has('loca')) {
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
    params: { [zlib.BROTLI_PARAM_QUALITY]: 11, [zlib.BROTLI_PARAM_MODE]: zlib.BROTLI_MODE_FONT },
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

/** A `GPOS` table with one `kern` feature: glyph pairs (first * 65536 + second) to an advance
 * change in font units, as pair positioning format 1. Offsets are 16 bit, so a very large kern
 * table would need extension lookups; no font of the corpus comes near (the guard below). */
function gposTable(pairs: Map<number, number>): Buffer {
  const u16 = (...values: number[]) => {
    const b = Buffer.alloc(2 * values.length);
    values.forEach((v, i) => b.writeUInt16BE(v & 0xffff, 2 * i));
    return b;
  };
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
  const lookupHead = 6 + 2 * subtables.length;
  const subOffsets: number[] = [];
  let at = lookupHead;
  for (const sub of subtables) {
    subOffsets.push(at);
    at += sub.length;
  }
  if (at > 0xffff) throw Error('kern table too large for one lookup: needs extension lookups');
  const scripts = Buffer.concat([
    u16(2),
    Buffer.from('DFLT'),
    u16(14),
    Buffer.from('latn'),
    u16(14),
    u16(4, 0, 0, 0xffff, 1, 0),
  ]);
  const features = Buffer.concat([u16(1), Buffer.from('kern'), u16(8), u16(0, 1, 0)]);
  const lookups = Buffer.concat([
    u16(1, 4),
    u16(2, 0, subtables.length, ...subOffsets),
    ...subtables,
  ]);
  return Buffer.concat([
    u16(1, 0, 10, 10 + scripts.length, 10 + scripts.length + features.length),
    scripts,
    features,
    lookups,
  ]);
}

/** A `GSUB` table with one `liga` feature: glyph sequences to the glyph that replaces them. */
function gsubTable(ligatures: { parts: number[]; glyph: number }[]): Buffer {
  const u16 = (...values: number[]) => {
    const b = Buffer.alloc(2 * values.length);
    values.forEach((v, i) => b.writeUInt16BE(v & 0xffff, 2 * i));
    return b;
  };
  const byFirst = new Map<number, { parts: number[]; glyph: number }[]>();
  for (const l of ligatures) byFirst.set(l.parts[0], [...(byFirst.get(l.parts[0]) ?? []), l]);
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
  const subtable = Buffer.concat([
    u16(1, at, firsts.length, ...setOffsets),
    ...sets,
    u16(1, firsts.length, ...firsts),
  ]);
  const scripts = Buffer.concat([
    u16(2),
    Buffer.from('DFLT'),
    u16(14),
    Buffer.from('latn'),
    u16(14),
    u16(4, 0, 0, 0xffff, 1, 0),
  ]);
  const features = Buffer.concat([u16(1), Buffer.from('liga'), u16(8), u16(0, 1, 0)]);
  const lookups = Buffer.concat([u16(1, 4), u16(4, 0, 1, 8), subtable]);
  return Buffer.concat([
    u16(1, 0, 10, 10 + scripts.length, 10 + scripts.length + features.length),
    scripts,
    features,
    lookups,
  ]);
}

/** A `cmap` with one Windows BMP subtable (format 4) from Unicode to glyph index. */
function cmapTable(mapping: Map<number, number>): Buffer {
  const codes = [...mapping.keys()].filter((c) => c < 0xffff).sort((a, b) => a - b);
  const segs = codes.length + 1;
  const sub = Buffer.alloc(16 + 8 * segs);
  const log = Math.floor(Math.log2(segs));
  sub.writeUInt16BE(4, 0);
  sub.writeUInt16BE(sub.length, 2);
  sub.writeUInt16BE(2 * segs, 6);
  sub.writeUInt16BE(2 * 2 ** log, 8);
  sub.writeUInt16BE(log, 10);
  sub.writeUInt16BE(2 * segs - 2 * 2 ** log, 12);
  [...codes, 0xffff].forEach((c, i) => {
    sub.writeUInt16BE(c, 14 + 2 * i);
    sub.writeUInt16BE(c, 16 + 2 * segs + 2 * i);
    const delta = c === 0xffff ? 1 : (mapping.get(c)! - c) & 0xffff;
    sub.writeUInt16BE(delta, 16 + 4 * segs + 2 * i);
  });
  const head = Buffer.alloc(12);
  head.writeUInt16BE(1, 2);
  head.writeUInt16BE(3, 4);
  head.writeUInt16BE(1, 6);
  head.writeUInt32BE(12, 8);
  return Buffer.concat([head, sub]);
}

/** The font with TeX's kerns and ligatures in place of its own: `GPOS` and `GSUB` replaced by
 * tables made from the `.tfm` (and a legacy `kern` table dropped). */
function withTfmPairs(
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
function withAdvances(tables: Tables, advances: Map<number, number>): Tables {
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

// ---------------------------------------------------------------- the measurements

type Check = {
  tfm: string;
  chars: number;
  /** Glyph names the target does not have, by name or by Unicode. */
  missing: string[];
  /** Characters whose advance is more than the limit away, as "name +0.28" (target minus `.tfm`, pt). */
  off: string[];
  over: number;
  maxPt: number;
  worst: string;
};
/** Names the Type 1 files use for glyphs the OpenType files name by code point. */
const ALIASES: Record<string, number> = { Germandbls: 0x1e9e, visiblespace: 0x2423 };
/** Every character of a `.tfm` against a font file's advance for the glyph pdfTeX draws there. */
function checkAdvances(
  name: string,
  tfm: Tfm,
  glyphNames: (string | undefined)[],
  source: FontFile,
  target: FontFile,
  extend: number,
): Check & { glyphOf: Map<number, Glyph> } {
  const check: Check = { tfm: name, chars: 0, missing: [], off: [], over: 0, maxPt: 0, worst: '' };
  const glyphOf = new Map<number, Glyph>();
  for (const [code, width] of tfm.widths) {
    const glyphName = glyphNames[code];
    if (!glyphName || glyphName === '.notdef') continue;
    check.chars++;
    const known = source.byName.get(glyphName)?.unicode ?? -1;
    const unicode = known >= 0 ? known : (ALIASES[glyphName] ?? -1);
    const glyph =
      target.byName.get(glyphName) ?? (unicode >= 0 ? target.byUnicode.get(unicode) : undefined);
    if (!glyph) {
      check.missing.push(glyphName);
      continue;
    }
    glyphOf.set(code, glyph);
    const signed = ((glyph.width / target.upm) * extend - width) * SIZE;
    const diff = Math.abs(signed);
    if (diff > LIMIT) {
      check.over++;
      check.off.push(`${glyphName} ${signed > 0 ? '+' : ''}${signed.toFixed(2)}`);
    }
    if (diff > check.maxPt) {
      check.maxPt = diff;
      check.worst = glyphName;
    }
  }
  return { ...check, glyphOf };
}

type BrowserJob = { id: string; woff2: string; chars: number[]; pairs: [number, number][] };
type BrowserResult = { loaded: boolean; chars: number[]; pairs: number[] };
/** Loads each WOFF2 in Chromium and measures advances and pair widths at 1000 px (1 px = 1/1000 em). */
async function measureInBrowser(jobs: BrowserJob[]): Promise<Map<string, BrowserResult>> {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent('<!doctype html><meta charset="utf-8"><canvas></canvas>');
  const results = new Map<string, BrowserResult>();
  for (const job of jobs) {
    const result = await page.evaluate(async (j) => {
      const bytes = Uint8Array.from(atob(j.woff2), (c) => c.charCodeAt(0));
      const face = new FontFace(j.id, bytes.buffer);
      try {
        await face.load();
      } catch {
        return { loaded: false, chars: [], pairs: [] };
      }
      document.fonts.add(face);
      const context = document.querySelector('canvas')!.getContext('2d')!;
      context.font = `1000px "${j.id}"`;
      const width = (s: string) => context.measureText(s).width;
      return {
        loaded: true,
        chars: j.chars.map((c) => width(String.fromCodePoint(c))),
        pairs: j.pairs.map(([a, b]) => width(String.fromCodePoint(a, b))),
      };
    }, job);
    results.set(job.id, result);
  }
  await browser.close();
  return results;
}

// ---------------------------------------------------------------- converting a Type 1 font

/** pdfTeX embeds the whole font (`<<`), pdf.js turns the Type 1 program into OpenType (CFF) as it
 * does to draw any PDF. The result has the font's glyphs under the PDF's codes. */
async function convertWithPdfJs(tfm: string, entry: MapEntry): Promise<Buffer | undefined> {
  const dir = join(WORK, 'convert', tfm);
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o777);
  const special = entry.enc ? ` <${entry.enc}` : '';
  const tex = String.raw`\pdfcompresslevel=0 \pdfmapline{=${tfm} ${entry.psName}${special} <<${entry.file}}
\font\f=${tfm} at 10pt \f \nopagenumbers
\count255=0 \loop \iffontchar\f\count255 \char\count255\ \fi \advance\count255 by 1 \ifnum\count255<256 \repeat
\bye
`;
  writeFileSync(join(dir, 'all.tex'), tex);
  inImage('pdftex -interaction=nonstopmode all.tex >/dev/null 2>&1; true', dir, true);
  if (!existsSync(join(dir, 'all.pdf'))) return undefined;
  const pdfjs = await import('../../apps/web/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(readFileSync(join(dir, 'all.pdf'))),
    fontExtraProperties: true,
    useSystemFonts: false,
    verbosity: 0,
  }).promise;
  const page = await doc.getPage(1);
  await page.getOperatorList();
  const text = await page.getTextContent();
  let data: Buffer | undefined;
  for (const id of new Set<string>(text.items.map((i: any) => i.fontName))) {
    const font = id ? (page.commonObjs.get(id) as any) : undefined;
    if (font?.data) data = Buffer.from(font.data);
  }
  await doc.loadingTask.destroy();
  return data;
}

/** One face measured in Chromium: the `.tfm` pdfTeX maps to the font file, and the virtual font
 * LaTeX sets with when the kerns live there. */
type Face = { label: string; tfm: string; virtual?: string };
const FACES: Face[] = [
  { label: 'Computer Modern', tfm: 'cmr10' },
  { label: 'Latin Modern', tfm: 'ec-lmr10' },
  { label: 'Times (URW Nimbus Roman)', tfm: 'ptmr8r' },
  {
    label: 'newtx text (TeX Gyre Termes X)',
    tfm: 'ntx-Regular-tlf-ot1r',
    virtual: 'ntx-Regular-tlf-ot1',
  },
  { label: 'Helvetica (TeX Gyre Heros)', tfm: 'rm-qhvr' },
  { label: 'Courier (URW Nimbus Mono)', tfm: 'pcrr8r' },
  { label: 'Inconsolata', tfm: 't1-zi4r-4' },
  { label: 'Helvetica (URW Nimbus Sans), not in the corpus', tfm: 'phvr8r' },
  { label: 'Palatino (URW Palladio), not in the corpus', tfm: 'pplr8r' },
];
const CONVERT: Face[] = [
  { label: 'Linux Libertine', tfm: 'LinLibertineT-tlf-t1--base', virtual: 'LinLibertineT-tlf-t1' },
  { label: 'Linux Biolinum', tfm: 'LinBiolinumT-tlf-t1--base', virtual: 'LinBiolinumT-tlf-t1' },
  { label: 'Times (URW Nimbus Roman)', tfm: 'ptmr8r' },
  { label: 'Computer Modern', tfm: 'cmr10' },
  { label: 'CM-Super (text companion)', tfm: 'tcrm1095' },
  { label: 'txfonts typewriter', tfm: 'txtt' },
];
/** Families the font service (P08) names that no paper of the corpus uses: checked all the same. */
const EXTRA: { file: string; tfm: string }[] = [
  { file: 'uhvr8a.pfb', tfm: 'phvr8r' },
  { file: 'uplr8a.pfb', tfm: 'pplr8r' },
];
const VIRTUAL = [...FACES, ...CONVERT].flatMap((f) => (f.virtual ? [f.virtual] : []));

// ---------------------------------------------------------------- main

const round = (n: number, digits = 3) => Number(n.toFixed(digits));

async function main(): Promise<void> {
  mkdirSync(join(WORK, 'build'), { recursive: true });
  await buildAll();

  // 1. What each paper embeds.
  const perPaper = new Map<string, { embedded: string[]; tfms: string[]; inPdf: string[] }>();
  for (const p of papers) {
    const found = fontsOf(p);
    const pdf = join(WORK, 'build', p.name, p.root.replace(/\.tex$/, '.pdf'));
    perPaper.set(p.name, { ...found, inPdf: await pdfFontNames(pdf) });
  }
  const embedded = [...new Set([...perPaper.values()].flatMap((p) => p.embedded))].sort();
  const pfbs = embedded.filter((f) => f.endsWith('.pfb'));
  const bitmaps = embedded.filter((f) => /\d+pk$/.test(f));

  // 2. Read the fonts, the map, the encodings and the metrics in the image.
  writeFileSync(join(WORK, 'dump.lua'), DUMP_LUA);
  writeFileSync(join(WORK, 'pfbs.txt'), pfbs.join('\n') + '\n');
  const type1 = parseDump(
    cached('pfb.tsv', () =>
      inImage(`texlua dump.lua $(cat pfbs.txt) $(kpsewhich ${EXTRA.map((e) => e.file).join(' ')})`),
    ),
  );
  const opentypeDirs =
    '/usr/share/texlive/texmf-dist/fonts/opentype /usr/share/texlive/texmf-dist/fonts/truetype ' +
    '/usr/share/texmf/fonts/opentype /usr/share/fonts';
  const opentype = parseDump(
    cached('otf.tsv', () =>
      inImage(
        `find ${opentypeDirs} \\( -name '*.otf' -o -name '*.ttf' \\) | sort | xargs texlua dump.lua 2>/dev/null`,
      ),
    ),
  );
  const fontMap = parseMap(cached('pdftex.map', () => inImage('cat "$(kpsewhich pdftex.map)"')));
  const sizes = cached('sizes.txt', () =>
    inImage(
      `du -sk ${opentypeDirs} /usr/share/texlive/texmf-dist/fonts/type1 /usr/share/texmf/fonts/type1; ` +
        `find ${opentypeDirs} \\( -name '*.otf' -o -name '*.ttf' \\) | wc -l`,
    ),
  );

  const type1ByFile = new Map(type1.map((f) => [basename(f.path), f]));
  const otfByFile = new Map(opentype.map((f) => [basename(f.path), f]));
  const otfByPsName = new Map<string, FontFile>();
  for (const f of opentype) if (!otfByPsName.has(f.psName)) otfByPsName.set(f.psName, f);

  const firstEntryOf = new Map<string, MapEntry>();
  for (const entry of fontMap.values())
    if (entry.file && !firstEntryOf.has(entry.file)) firstEntryOf.set(entry.file, entry);

  // The `.tfm`s pdfTeX read that the map sends to an embedded file.
  const usedTfms = new Map<string, MapEntry>();
  for (const p of perPaper.values()) {
    const files = new Set(p.embedded.map((f) => basename(f)));
    for (const t of p.tfms) {
      const entry = fontMap.get(t);
      if (entry?.file && files.has(entry.file)) usedTfms.set(t, entry);
    }
    // Fonts preloaded in the format (cmr7, cmmi5 ...) are read from no file, so the recorder does
    // not list them: take the map entry named as the file is, or the file's first entry.
    for (const file of files) {
      if ([...usedTfms.values()].some((e) => e.file === file)) continue;
      const stem = file.replace(/\.pfb$/, '');
      const entry = fontMap.get(stem)?.file === file ? fontMap.get(stem) : firstEntryOf.get(file);
      if (entry) usedTfms.set(entry.tfm, entry);
    }
  }
  for (const extra of EXTRA) {
    const entry = fontMap.get(extra.tfm);
    if (entry && !usedTfms.has(extra.tfm)) usedTfms.set(extra.tfm, entry);
  }
  const encNames = [...new Set([...usedTfms.values()].flatMap((e) => (e.enc ? [e.enc] : [])))];
  writeFileSync(join(WORK, 'tfms.txt'), [...usedTfms.keys()].join('\n') + '\n');
  writeFileSync(join(WORK, 'encs.txt'), encNames.join('\n') + '\n');
  writeFileSync(join(WORK, 'vfs.txt'), VIRTUAL.join('\n') + '\n');
  const bundle = cached('metrics.txt', () =>
    inImage(
      'for t in $(cat tfms.txt); do echo "@@@PL $t"; tftopl "$(kpsewhich $t.tfm)" 2>/dev/null; done; ' +
        'for e in $(cat encs.txt); do echo "@@@ENC $e"; cat "$(kpsewhich $e)"; done; ' +
        'for v in $(cat vfs.txt); do echo "@@@VPL $v"; vftovp "$(kpsewhich $v.vf)" "$(kpsewhich $v.tfm)" 2>/dev/null; done',
    ),
  );
  const tfms = new Map<string, Tfm>();
  const encs = new Map<string, string[]>();
  const virtuals = new Map<string, string>();
  for (const part of bundle.split('@@@').slice(1)) {
    const [, kind, name] = /^(PL|ENC|VPL) (\S+)\n/.exec(part)!;
    const body = part.slice(part.indexOf('\n') + 1);
    if (kind === 'VPL') virtuals.set(name, body);
    else if (kind === 'PL') tfms.set(name, parsePl(body));
    else encs.set(name, parseEnc(body));
  }

  // 3. Per embedded file: where a web font can come from, and the advances against the `.tfm`.
  type Row = {
    file: string;
    psName: string;
    family: string;
    licence: string;
    maths: boolean;
    papers: string[];
    served: 'opentype-same' | 'opentype-twin' | 'convert' | 'none';
    opentype?: string;
    tfms: string[];
    type1Check?: Omit<Check, 'tfm'> & { tfms: number; absent: number };
    opentypeCheck?: Omit<Check, 'tfm'> & { tfms: number; absent: number };
  };
  const rows: Row[] = [];
  const details = new Map<string, ReturnType<typeof checkAdvances>[]>();
  const merge = (checks: Check[]) => ({
    tfms: checks.length,
    chars: checks.reduce((n, c) => n + c.chars, 0),
    missing: [...new Set(checks.flatMap((c) => c.missing))],
    absent: checks.reduce((n, c) => n + c.missing.length, 0),
    off: [...new Set(checks.flatMap((c) => c.off))],
    over: checks.reduce((n, c) => n + c.over, 0),
    maxPt: round(Math.max(0, ...checks.map((c) => c.maxPt)), 4),
    worst: checks.reduce((w, c) => (c.maxPt > w.maxPt ? c : w), checks[0])?.worst ?? '',
  });
  for (const path of type1.map((f) => f.path)) {
    const file = basename(path);
    const stem = file.replace(/\.pfb$/, '');
    const source = type1ByFile.get(file)!;
    const family = familyOf(stem);
    const same = otfByPsName.get(source.psName);
    const twinName = family.twin?.(stem);
    const twin = twinName ? otfByFile.get(twinName) : undefined;
    const target = same ?? twin;
    const mine = [...usedTfms.entries()].filter(([, e]) => e.file === file);
    const type1Checks: Check[] = [];
    const targetChecks: ReturnType<typeof checkAdvances>[] = [];
    for (const [name, entry] of mine) {
      const tfm = tfms.get(name);
      if (!tfm) continue;
      const names: (string | undefined)[] = entry.enc
        ? (encs.get(entry.enc) ?? [])
        : source.builtin instanceof Map
          ? Array.from({ length: 256 }, (_, code) =>
              (source.builtin as Map<number, string>).get(code),
            )
          : [];
      type1Checks.push(checkAdvances(name, tfm, names, source, source, entry.extend));
      if (target) targetChecks.push(checkAdvances(name, tfm, names, source, target, entry.extend));
    }
    details.set(file, targetChecks);
    rows.push({
      file,
      psName: source.psName,
      family: family.family,
      licence: family.licence,
      maths: MATHS.test(stem),
      papers: [...perPaper.entries()].filter(([, p]) => p.embedded.includes(path)).map(([n]) => n),
      served: same ? 'opentype-same' : twin ? 'opentype-twin' : 'convert',
      opentype: target ? basename(target.path) : undefined,
      tfms: mine.map(([n]) => n),
      type1Check: type1Checks.length ? merge(type1Checks) : undefined,
      opentypeCheck: targetChecks.length ? merge(targetChecks) : undefined,
    });
  }
  // Fonts a PDF holds that pdfTeX did not embed from a Type 1 file: XeLaTeX's OpenType fonts, and
  // fonts inside included figures.
  const type1Names = new Set(type1.map((f) => f.psName));
  const paperOf = new Map(papers.map((p) => [p.name, p]));
  const otherRows = [...perPaper.entries()].flatMap(([paper, p]) =>
    p.inPdf
      .map((label) => ({ label, psName: label.replace(/ \(.*\)$/, '') }))
      .filter((f) => paperOf.get(paper)!.engine === 'xelatex' || !type1Names.has(f.psName))
      .map((f) => {
        const file = otfByPsName.get(f.psName)?.path;
        const set = paperOf.get(paper)!.engine === 'xelatex' && file !== undefined;
        return {
          paper,
          font: f.label,
          from: set ? 'text' : 'figure',
          file: set ? file : undefined,
        };
      }),
  );

  // 4. In Chromium: one text face per family, as shipped and with the `.tfm`'s metrics written in.
  const browserRows: any[] = [];
  if (BROWSER) {
    const fileCache = new Map<string, Buffer>();
    const otfBytes = (path: string) => {
      if (!fileCache.has(path))
        fileCache.set(path, Buffer.from(inImage(`cat '${path}'`), 'latin1'));
      return fileCache.get(path)!;
    };
    const namesOf = (entry: MapEntry, source: FontFile): (string | undefined)[] =>
      entry.enc
        ? (encs.get(entry.enc) ?? [])
        : source.builtin instanceof Map
          ? Array.from({ length: 256 }, (_, code) =>
              (source.builtin as Map<number, string>).get(code),
            )
          : [];
    /** The kerns TeX applies: the `.tfm`'s own, or those of the virtual font set over it, carried
     * to the base font's codes where the virtual font maps a character to exactly one of them. */
    const pairsOf = (
      face: Face,
    ): { kerns: Map<string, number>; ligs: Map<string, number>; from: string } => {
      const base = tfms.get(face.tfm)!;
      const vpl = face.virtual ? virtuals.get(face.virtual) : undefined;
      if (!vpl) return { kerns: base.kerns, ligs: base.ligs, from: face.tfm };
      const outer = parsePl(vpl);
      const code = (kind: string, value: string) =>
        kind === 'C' ? value.charCodeAt(0) : kind === 'O' ? parseInt(value, 8) : Number(value);
      const fonts = new Map(
        [...vpl.matchAll(/^\(MAPFONT D (\d+)\n\s*\(FONTNAME (\S+)\)/gm)].map((m) => [m[1], m[2]]),
      );
      const first = [...fonts.keys()][0];
      const to = new Map<number, number>();
      for (const block of vpl.split(/^\(CHARACTER /m).slice(1)) {
        const [, kind, value] = /^([COD]) (\S+)/.exec(block)!;
        const map = /\(MAP\n([\s\S]*?)\n {6}\)/.exec(block)?.[1];
        if (map === undefined) {
          if (fonts.get(first) === face.tfm) to.set(code(kind, value), code(kind, value));
          continue;
        }
        const step = /^\s*(?:\(SELECTFONT D (\d+)\)\s*)?\(SETCHAR ([COD]) (\S+)\)\s*$/.exec(map);
        if (step && fonts.get(step[1] ?? first) === face.tfm)
          to.set(code(kind, value), code(step[2], step[3]));
      }
      const carry = (key: string) => {
        const [a, b] = key.split(' ').map((n) => to.get(Number(n)));
        return a === undefined || b === undefined ? undefined : `${a} ${b}`;
      };
      const kerns = new Map<string, number>();
      const ligs = new Map<string, number>();
      for (const [key, value] of outer.kerns) {
        const baseKey = carry(key);
        if (baseKey) kerns.set(baseKey, value);
      }
      for (const [key, value] of outer.ligs) {
        const baseKey = carry(key);
        if (baseKey) ligs.set(baseKey, to.get(value) ?? -1);
      }
      return { kerns, ligs, from: face.virtual! };
    };
    mkdirSync(join(WORK, 'woff2'), { recursive: true });
    const jobs: BrowserJob[] = [];
    const plans: any[] = [];
    const plan = (
      face: Face,
      tables: Tables,
      flavor: number,
      glyphOf: Map<number, Glyph>,
      upm: number,
      how: string,
      sourceBytes: number,
    ) => {
      const tfm = tfms.get(face.tfm)!;
      const { kerns, ligs, from } = pairsOf(face);
      const unicodeOf = (code: number) => {
        const u = glyphOf.get(code)?.unicode ?? -1;
        return u > 0x20 && u !== 0xad && !(u >= 0x300 && u < 0x370) && u < 0xe000 ? u : undefined;
      };
      const chars = [...tfm.widths.keys()].filter((c) => unicodeOf(c) !== undefined);
      const pairs = [...kerns.keys()]
        .map((k) => k.split(' ').map(Number) as [number, number])
        .filter(([a, b]) => unicodeOf(a) !== undefined && unicodeOf(b) !== undefined);
      // Every pair of letters TeX neither kerns nor joins: a font that kerns or joins them shows.
      const letters = chars.filter((c) => /[A-Za-z]/.test(String.fromCodePoint(unicodeOf(c)!)));
      const plain: [number, number][] = [];
      for (const a of letters)
        for (const b of letters)
          if (!kerns.has(`${a} ${b}`) && !ligs.has(`${a} ${b}`)) plain.push([a, b]);
      // Pairs TeX joins into one character: the typed pair must be as wide as that character.
      const joined = [...ligs.entries()]
        .filter(([, result]) => result >= 0 && tfm.widths.has(result) && glyphOf.has(result))
        .map(([k]) => k.split(' ').map(Number) as [number, number])
        .filter(([a, b]) => unicodeOf(a) !== undefined && unicodeOf(b) !== undefined);
      const kernPairs = new Map<number, number>();
      for (const [key, value] of kerns) {
        const [a, b] = key.split(' ').map(Number);
        const [ga, gb] = [glyphOf.get(a), glyphOf.get(b)];
        if (ga && gb) kernPairs.set(ga.gid * 65536 + gb.gid, Math.round(value * upm));
      }
      const advances = new Map<number, number>();
      for (const [code, width] of tfm.widths) {
        const glyph = glyphOf.get(code);
        if (glyph && Math.abs(width - glyph.width / upm) * SIZE > LIMIT)
          advances.set(glyph.gid, Math.round(width * upm));
      }
      // TeX's ligature steps work on pairs and can chain (f f -> ff, ff i -> ffi); a font wants
      // the whole typed sequence, so each step is unfolded into the characters that lead to it.
      const typed = (c: number, depth = 0): number[][] => {
        const ways: number[][] = [[c]];
        if (depth < 3)
          for (const [key, result] of ligs) {
            if (result !== c) continue;
            const [a, b] = key.split(' ').map(Number);
            for (const left of typed(a, depth + 1)) ways.push([...left, b]);
          }
        return ways;
      };
      const ligatures: { parts: number[]; glyph: number }[] = [];
      const seen = new Set<string>();
      for (const result of new Set(ligs.values())) {
        const glyph = glyphOf.get(result);
        if (!glyph) continue;
        for (const way of typed(result).filter((w) => w.length > 1)) {
          const parts = way.map((c) => glyphOf.get(c)?.gid);
          if (parts.includes(undefined) || seen.has(parts.join(' '))) continue;
          seen.add(parts.join(' '));
          ligatures.push({ parts: parts as number[], glyph: glyph.gid });
        }
      }
      const variants: [string, Tables][] = [
        ['as it is', tables],
        [
          `TeX's ${advances.size} advances, ${kernPairs.size} kerns and ${ligatures.length} ligatures written in`,
          withAdvances(withTfmPairs(tables, kernPairs, ligatures), advances),
        ],
      ];
      for (const [variant, t] of variants) {
        const bytes = woff2(flavor, t);
        const id = `f${jobs.length}`;
        writeFileSync(join(WORK, 'woff2', `${id}-${face.tfm}.woff2`), bytes);
        jobs.push({
          id,
          woff2: bytes.toString('base64'),
          chars: chars.map((c) => unicodeOf(c)!),
          pairs: [...pairs, ...plain, ...joined].map(([a, b]) => [unicodeOf(a)!, unicodeOf(b)!]),
        });
        const text = [...pairs, ...plain, ...joined].map(([a, b]) =>
          String.fromCodePoint(unicodeOf(a)!, unicodeOf(b)!),
        );
        plans.push({
          id,
          face,
          variant,
          how,
          chars,
          pairs,
          plain,
          joined,
          text,
          kerns,
          ligs,
          kernsFrom: from,
          woff2Bytes: bytes.length,
          sourceBytes,
        });
      }
    };
    for (const face of FACES) {
      const entry = usedTfms.get(face.tfm);
      const check = entry?.file
        ? details.get(entry.file)?.find((c) => c.tfm === face.tfm)
        : undefined;
      const row = rows.find((r) => r.file === entry?.file);
      if (!entry || !check || !row?.opentype) {
        browserRows.push({
          label: face.label,
          tfm: face.tfm,
          skipped: 'no OpenType file, or not in the corpus',
        });
        continue;
      }
      const target = otfByFile.get(row.opentype)!;
      const bytes = otfBytes(target.path);
      const sfnt = readSfnt(bytes);
      plan(
        face,
        sfnt.tables,
        sfnt.flavor,
        check.glyphOf,
        target.upm,
        `\`${row.opentype}\``,
        bytes.length,
      );
    }

    // 5. Type 1 to OpenType with what is here: pdf.js converts the outlines; the advances come
    // from the Type 1 file, the code points from its glyph names, the kerns from the `.tfm`.
    for (const face of CONVERT) {
      const entry = usedTfms.get(face.tfm);
      const tfm = tfms.get(face.tfm);
      const source = entry?.file ? type1ByFile.get(entry.file) : undefined;
      if (!entry?.file || !tfm || !source) {
        browserRows.push({ label: face.label, tfm: face.tfm, skipped: 'not in the corpus' });
        continue;
      }
      const started = performance.now();
      const converted = await convertWithPdfJs(face.tfm, entry);
      const seconds = round((performance.now() - started) / 1000, 1);
      if (!converted) {
        browserRows.push({ label: face.label, tfm: face.tfm, skipped: 'pdf.js gave no font data' });
        continue;
      }
      writeFileSync(join(WORK, 'convert', face.tfm, 'converted.otf'), converted);
      const sfnt = readSfnt(converted);
      const upm = sfnt.tables.get('head')!.readUInt16BE(18);
      // pdf.js writes a `.notdef` of its own, then the Type 1 file's `.notdef`, then every other
      // glyph in the file's order; the names it writes into the CFF sit one glyph late. So the
      // order is taken from the Type 1 file itself (`t1disasm`) and checked against the advances
      // pdf.js wrote for the characters of this encoding: any miss and the font is not used.
      const order = inImage(
        `t1disasm "$(kpsewhich ${entry.file})" | awk '/\\/CharStrings/{f=1} f' | grep -a -o '^/[^ ]* *{'`,
      )
        .split('\n')
        .map((line) => line.replace(/^\/| *\{$/g, ''))
        .filter((name) => name);
      const inFont = [
        ...order.filter((name) => name === '.notdef'),
        ...order.filter((name) => name !== '.notdef'),
      ];
      const gidOf = new Map(inFont.map((name, i) => [name, i + 1]));
      const hmtx = sfnt.tables.get('hmtx')!;
      const long = sfnt.tables.get('hhea')!.readUInt16BE(34);
      const names = namesOf(entry, source);
      let placed = 0;
      let encoded = 0;
      for (const [code] of tfm.widths) {
        const name = names[code];
        const gid = name ? gidOf.get(name) : undefined;
        const original = name ? source.byName.get(name) : undefined;
        if (gid === undefined || !original) continue;
        encoded++;
        const written = hmtx.readUInt16BE(4 * Math.min(gid, long - 1));
        if (Math.abs(written / upm - original.width / source.upm) < 0.0015) placed++;
      }
      if (placed < encoded) {
        browserRows.push({
          label: face.label,
          tfm: face.tfm,
          skipped: `glyph order not as expected: ${placed} of ${encoded} characters where the Type 1 file has them`,
        });
        continue;
      }
      const cmap = new Map<number, number>();
      const advances = new Map<number, number>();
      let kept = 0;
      for (const glyph of source.glyphs) {
        const gid = gidOf.get(glyph.name);
        if (gid === undefined) continue;
        kept++;
        advances.set(gid, Math.round((glyph.width * upm) / source.upm));
        if (glyph.unicode > 0 && glyph.unicode < 0xffff && !cmap.has(glyph.unicode))
          cmap.set(glyph.unicode, gid);
      }
      const tables = withAdvances(sfnt.tables, advances);
      tables.set('cmap', cmapTable(cmap));
      const glyphOf = new Map<number, Glyph>();
      for (const [code] of tfm.widths) {
        const name = names[code];
        const gid = name ? gidOf.get(name) : undefined;
        const original = name ? source.byName.get(name) : undefined;
        if (gid !== undefined && original)
          glyphOf.set(code, {
            gid,
            name: name!,
            unicode: original.unicode,
            width: advances.get(gid)!,
          });
      }
      plan(
        face,
        tables,
        sfnt.flavor,
        glyphOf,
        upm,
        `converted from \`${entry.file}\` (${kept} of ${order.length} glyphs, ${cmap.size} with a code point; glyph order checked on ${placed} of ${encoded} characters; ${seconds} s)`,
        converted.length,
      );
    }

    const measured = await measureInBrowser(jobs);
    for (const p of plans) {
      const m = measured.get(p.id)!;
      const tfm = tfms.get(p.face.tfm)!;
      const row: any = {
        label: p.face.label,
        tfm: p.face.tfm,
        kernsFrom: p.kernsFrom,
        font: p.how,
        variant: p.variant,
        loaded: m.loaded,
        woff2Bytes: p.woff2Bytes,
        sourceBytes: p.sourceBytes,
      };
      if (m.loaded) {
        const advance = new Map<number, number>();
        let over = 0;
        let max = 0;
        p.chars.forEach((code: number, i: number) => {
          advance.set(code, m.chars[i]);
          const diff = Math.abs(m.chars[i] / 1000 - tfm.widths.get(code)!) * SIZE;
          if (diff > LIMIT) over++;
          max = Math.max(max, diff);
        });
        const pairCheck = (
          list: [number, number][],
          offset: number,
          expected: (k: string) => number,
        ) => {
          let wrong = 0;
          let worst = 0;
          const examples: string[] = [];
          list.forEach(([a, b], i) => {
            const got = (m.pairs[offset + i] - advance.get(a)! - advance.get(b)!) / 1000;
            const want = expected(`${a} ${b}`);
            const diff = Math.abs(got - want) * SIZE;
            if (diff > LIMIT) {
              wrong++;
              if (examples.length < 12)
                examples.push(
                  `${p.text[offset + i]} ${(got * SIZE).toFixed(2)} for ${(want * SIZE).toFixed(2)}`,
                );
            }
            worst = Math.max(worst, diff);
          });
          return { pairs: list.length, wrong, worstPt: round(worst, 3), examples };
        };
        row.advances = { chars: p.chars.length, over, maxPt: round(max, 4) };
        row.kerned = pairCheck(p.pairs, 0, (k) => p.kerns.get(k)!);
        row.unkerned = pairCheck(p.plain, p.pairs.length, () => 0);
        // A joined pair is as wide as the character it becomes.
        const joinedAt = p.pairs.length + p.plain.length;
        const unjoined = p.joined.filter(
          ([a, b]: [number, number], i: number) =>
            Math.abs(m.pairs[joinedAt + i] / 1000 - tfm.widths.get(p.ligs.get(`${a} ${b}`)!)!) *
              SIZE >
            LIMIT,
        );
        row.joined = {
          pairs: p.joined.length,
          wrong: unjoined.length,
          examples: unjoined.map(
            ([a, b]: [number, number]) =>
              p.text[
                joinedAt + p.joined.findIndex(([x, y]: [number, number]) => x === a && y === b)
              ],
          ),
        };
      }
      browserRows.push(row);
    }
  }

  // Report.
  const results = {
    image: IMAGE,
    sizePt: SIZE,
    limitPt: LIMIT,
    papers: Object.fromEntries(perPaper),
    bitmaps,
    rows,
    otherFonts: otherRows,
    browser: browserRows,
    imageFontFolders: sizes.trim().split('\n'),
    notices: Object.fromEntries(type1.map((f) => [basename(f.path), f.notice])),
  };
  writeFileSync(join(WORK, 'results.json'), JSON.stringify(results, null, 2) + '\n');

  const verdict = (r: Row) =>
    r.served === 'opentype-same'
      ? `OpenType in the image: \`${r.opentype}\``
      : r.served === 'opentype-twin'
        ? `OpenType in the image, twin family: \`${r.opentype}\``
        : r.maths
          ? 'not needed (maths: KaTeX draws it); convertible'
          : HELD_BACK.has(r.licence)
            ? 'convertible; held back for its licence'
            : 'converted from the Type 1 file';
  const md: string[] = [];
  md.push(
    '| Family | Files | Papers | Web font from | Characters within 0.01 pt of the `.tfm`, file as it is | Characters that differ or are not found |',
  );
  md.push('| --- | --- | --- | --- | --- | --- |');
  const families = new Map<string, Row[]>();
  for (const r of rows) families.set(r.family, [...(families.get(r.family) ?? []), r]);
  for (const [family, list] of families) {
    const checks = list.flatMap((r) =>
      (r.opentypeCheck ?? r.type1Check) ? [(r.opentypeCheck ?? r.type1Check)!] : [],
    );
    const chars = checks.reduce((n, c) => n + c.chars, 0);
    const good = checks.reduce((n, c) => n + c.chars - c.absent - c.over, 0);
    const odd = [
      ...new Set(checks.flatMap((c) => [...c.off.map((o) => o.split(' ')[0]), ...c.missing])),
    ];
    const where = [...new Set(list.map((r) => verdict(r).replace(/: `.*$/, '')))].join('; ');
    const paperCount = new Set(list.flatMap((r) => r.papers)).size;
    md.push(
      `| ${family} | ${list.length} | ${paperCount || 'none'} | ${where} | ${good} of ${chars} (max ${Math.max(0, ...checks.map((c) => c.maxPt))} pt) | ${odd.length ? odd.map((o) => `\`${o}\``).join(' ') : ''} |`,
    );
  }
  md.push('');
  const check = (c?: Row['opentypeCheck']) =>
    c ? `${c.chars - c.absent - c.over} of ${c.chars} (max ${c.maxPt})` : 'n/a';
  md.push(
    '| Font file | PostScript name | Papers | Web font from | Advances within 0.01 pt of the `.tfm`: OpenType | the Type 1 file itself |',
  );
  md.push('| --- | --- | --- | --- | --- | --- |');
  for (const r of rows) {
    const from = verdict(r);
    md.push(
      `| \`${r.file}\` | ${r.psName} | ${r.papers.length || 'none'} | ${from} | ${check(r.opentypeCheck)} | ${check(r.type1Check)} |`,
    );
  }
  md.push('');
  md.push(
    '| Family | `.tfm` (kerns from) | Font | Variant | Loads | WOFF2 bytes (file) | Advances in Chromium | Pairs TeX kerns | Pairs TeX joins | Letter pairs TeX leaves alone |',
  );
  md.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const b of browserRows) {
    const tfmCell = `\`${b.tfm}\`${b.kernsFrom && b.kernsFrom !== b.tfm ? ` (\`${b.kernsFrom}\`)` : ''}`;
    if (b.skipped) md.push(`| ${b.label} | ${tfmCell} | skipped: ${b.skipped} | | | | | | | |`);
    else if (!b.loaded)
      md.push(
        `| ${b.label} | ${tfmCell} | ${b.font} | ${b.variant} | **no** | ${b.woff2Bytes} | | | | |`,
      );
    else
      md.push(
        `| ${b.label} | ${tfmCell} | ${b.font} | ${b.variant} | yes | ${b.woff2Bytes} (${b.sourceBytes}) | ${b.advances.chars - b.advances.over} of ${b.advances.chars} (max ${b.advances.maxPt} pt) | ${b.kerned.pairs - b.kerned.wrong} of ${b.kerned.pairs} (worst ${b.kerned.worstPt} pt) | ${b.joined.pairs - b.joined.wrong} of ${b.joined.pairs} | ${b.unkerned.pairs - b.unkerned.wrong} of ${b.unkerned.pairs} (worst ${b.unkerned.worstPt} pt) |`,
      );
  }
  md.push('');
  md.push('| Paper | Font in the PDF that TeX did not set from a Type 1 file | Where it is from |');
  md.push('| --- | --- | --- |');
  for (const o of otherRows)
    md.push(
      `| ${o.paper} | ${o.font} | ${o.from === 'text' ? `set by XeLaTeX from \`${basename(o.file!)}\`` : 'inside an included figure'} |`,
    );
  writeFileSync(join(WORK, 'tables.md'), md.join('\n') + '\n');
  console.log(md.join('\n'));
  const used = rows.filter((r) => r.papers.length);
  const text = used.filter((r) => !r.maths);
  const count = (served: Row['served']) => text.filter((r) => r.served === served).length;
  console.log(
    `\n${used.length} Type 1 files embedded by ${papers.length} papers, ${bitmaps.length} bitmap fonts. ` +
      `${text.length} text faces: ${count('opentype-same')} already OpenType, ` +
      `${count('opentype-twin')} with an OpenType twin, ${count('convert')} to convert. ` +
      `${used.length - text.length} maths fonts. Other fonts in the PDFs: ` +
      `${otherRows.filter((x) => x.from === 'text').length} set by XeLaTeX from OpenType in the image, ` +
      `${otherRows.filter((x) => x.from === 'figure').length} inside included figures.`,
  );
  console.log(`Results: ${join(WORK, 'results.json')}, ${join(WORK, 'tables.md')}`);
}

await main();
