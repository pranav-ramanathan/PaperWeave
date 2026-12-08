// Pages: the font service's storage half (DESIGN 4.4, owner decision D4). The worker makes a web
// font from a file in the TeX image (apps/workers fonts.ts); here it is stored by content hash and
// given out:
//   - a free font of TeX Live is the same file for every paper, one row per TeX font name, and may
//     be fetched by anyone (it is public by its licence; it is a font, not a paper's content);
//   - a font a paper brought is stored for that paper only and given only to its members.
// A hash that belongs to no font the person may have is "no such font", the same answer as a hash
// that belongs to none, so the route cannot be used to find out what a paper holds.
import { authorize } from './authz.ts';
import type { BlobStore } from './blobs.ts';
import type { Db } from './db.ts';
import { AppError } from './errors.ts';
import { id } from './projects.ts';

/** The licences a font may be shared under. The table's own check says the same. */
export const FREE_LICENCES = ['gust', 'lppl', 'ofl'] as const;

export type FontInfo = {
  texName: string;
  family: string;
  weight: 400 | 700;
  style: 'normal' | 'italic';
  designSize: number;
  licence: string;
  licenceSource: 'font' | 'package' | 'paper';
  sourceFile: string;
  notice: string;
};

export type StoredFont = FontInfo & {
  /** The address of the file: `/fonts/tex/<digest>`. */
  digest: string;
  /** Null for a free font shared by every paper. */
  projectId: string | null;
};

const HASH = /^[0-9a-f]{64}$/;
const COLUMNS = `tex_name, digest, project_id, family, weight, style, design_size, licence,
  licence_source, source_file, notice`;

const stored = (row: Record<string, unknown>): StoredFont => ({
  texName: row.tex_name as string,
  digest: row.digest as string,
  projectId: (row.project_id as string | null) ?? null,
  family: row.family as string,
  weight: row.weight as 400 | 700,
  style: row.style as 'normal' | 'italic',
  designSize: row.design_size as number,
  licence: row.licence as string,
  licenceSource: row.licence_source as 'font' | 'package' | 'paper',
  sourceFile: row.source_file as string,
  notice: row.notice as string,
});

/**
 * The shared fonts every page may draw with, made by the worker when it starts (apps/workers
 * fontwarm.ts) and declared to the page by `/fonts/tex/faces.css`: the four faces of each
 * standard family at its 10 point design size, the one that answers to the family's own name.
 * Only these are declared, so that no two declarations share a family, weight and style (Latin
 * Modern's sans is stored under the same family as its roman: declared together, one would draw
 * the other's text). Its small capitals are a family of their own, "PW Latin Modern Caps", which
 * the page asks for by name (`\textsc`, F27-SMALLCAPS).
 *
 * `first` are the faces of the checked-in class looks (packages/layout looks): Computer and
 * Latin Modern for article and amsart, Termes for IEEEtran. The worker makes them before it
 * says it is ready; the rest after.
 */
export const STANDARD_TEX_FONTS: { first: readonly string[]; later: readonly string[] } = {
  first: [
    // PW Latin Modern: roman, bold, italic, bold italic; its typewriter.
    'cmr10',
    'cmbx10',
    'cmti10',
    'cmbxti10',
    'cmtt10',
    'cmitt10',
    // PW Latin Modern Caps: the small capitals.
    'cmcsc10',
    // PW TeX Gyre Termes (Times).
    'ptmr8r',
    'ptmb8r',
    'ptmri8r',
    'ptmbi8r',
  ],
  later: [
    // PW TeX Gyre Heros (Helvetica), Cursor (Courier), Pagella (Palatino).
    'phvr8r',
    'phvb8r',
    'phvro8r',
    'phvbo8r',
    'pcrr8r',
    'pcrb8r',
    'pcrro8r',
    'pcrbo8r',
    'pplr8r',
    'pplb8r',
    'pplri8r',
    'pplbi8r',
  ],
};

/** All of `STANDARD_TEX_FONTS`, in the order they are made. */
export const standardTexFonts = () => [...STANDARD_TEX_FONTS.first, ...STANDARD_TEX_FONTS.later];

/** The shared fonts of these TeX names that are stored, in the order asked. */
export async function sharedFonts(db: Db, texNames: readonly string[]): Promise<StoredFont[]> {
  const rows = (
    await db.query(`select ${COLUMNS} from fonts where project_id is null and tex_name = any($1)`, [
      texNames,
    ])
  ).rows.map(stored);
  const at = new Map(texNames.map((n, i) => [n, i]));
  return rows.sort((a, b) => at.get(a.texName)! - at.get(b.texName)!);
}

/** The address a font file is fetched from. */
export const fontUrl = (digest: string) => `/fonts/tex/${digest}`;

/**
 * Keep a free font of TeX Live for every paper. The same TeX font is stored once: asked again, it
 * gives back what is there. A licence that does not allow sharing is refused here and by the table.
 */
export async function storeSharedFont(
  db: Db,
  store: BlobStore,
  info: FontInfo,
  bytes: Uint8Array,
): Promise<StoredFont> {
  if (!(FREE_LICENCES as readonly string[]).includes(info.licence))
    throw new AppError(
      'invalid_input',
      `A font under "${info.licence}" is not shared between papers.`,
    );
  const digest = await store.put(bytes);
  await db.query(
    `insert into fonts (project_id, tex_name, digest, family, weight, style, design_size, licence,
       licence_source, source_file, notice)
     values (null, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     on conflict (tex_name) where project_id is null do nothing`,
    [
      info.texName,
      digest,
      info.family,
      info.weight,
      info.style,
      info.designSize,
      info.licence,
      info.licenceSource,
      info.sourceFile,
      info.notice,
    ],
  );
  const row = (
    await db.query(`select ${COLUMNS} from fonts where project_id is null and tex_name = $1`, [
      info.texName,
    ])
  ).rows[0]!;
  return stored(row);
}

/**
 * Keep a font of one paper's own, for the people on that paper. Only someone who may write to the
 * paper may add one. Its licence is the authors' matter and is recorded as such.
 */
export async function storePaperFont(
  db: Db,
  store: BlobStore,
  userId: string,
  projectId: string,
  info: Omit<FontInfo, 'licence' | 'licenceSource'>,
  bytes: Uint8Array,
): Promise<StoredFont> {
  await authorize(db, userId, id(projectId), 'file.write');
  const digest = await store.put(bytes);
  const row = (
    await db.query(
      `insert into fonts (project_id, tex_name, digest, family, weight, style, design_size, licence,
         licence_source, source_file, notice)
       values ($1, $2, $3, $4, $5, $6, $7, 'paper', 'paper', $8, $9)
       on conflict (project_id, tex_name) where project_id is not null
         do update set digest = excluded.digest, family = excluded.family, weight = excluded.weight,
           style = excluded.style, design_size = excluded.design_size,
           source_file = excluded.source_file, notice = excluded.notice
       returning ${COLUMNS}`,
      [
        projectId,
        info.texName,
        digest,
        info.family,
        info.weight,
        info.style,
        info.designSize,
        info.sourceFile,
        info.notice,
      ],
    )
  ).rows[0]!;
  return stored(row);
}

/** The free font stored for a TeX font name, if the worker has made it. */
export async function sharedFont(db: Db, texName: string): Promise<StoredFont | null> {
  const row = (
    await db.query(`select ${COLUMNS} from fonts where project_id is null and tex_name = $1`, [
      texName,
    ])
  ).rows[0];
  return row ? stored(row) : null;
}

/**
 * The fonts to draw a paper with, for the TeX fonts it names: the paper's own where it has one,
 * else the shared one. For a member of the paper; anyone else is told there is no such project.
 */
export async function paperFonts(
  db: Db,
  userId: string,
  projectId: string,
  texNames: string[],
): Promise<StoredFont[]> {
  await authorize(db, userId, id(projectId), 'project.read');
  const rows = (
    await db.query(
      `select distinct on (tex_name) ${COLUMNS} from fonts
       where tex_name = any($2) and (project_id = $1 or project_id is null)
       order by tex_name, project_id nulls last`,
      [id(projectId), texNames],
    )
  ).rows;
  return rows.map(stored);
}

export type FontFile =
  { bytes: Uint8Array; shared: true } | { bytes: Uint8Array; shared: false; projectId: string };

/**
 * The bytes of a font by its hash, for the person asking (null if nobody signed in). A free font
 * goes to anyone. A paper's own goes only to someone on that paper; to anyone else, and for a hash
 * that is nothing, it is "no such font".
 */
export async function fontFile(
  db: Db,
  store: BlobStore,
  userId: string | null,
  digest: string,
): Promise<FontFile> {
  const none = new AppError('not_found', 'No such font.');
  if (!HASH.test(digest)) throw none;
  const rows = (
    await db.query(
      'select project_id from fonts where digest = $1 order by project_id nulls first',
      [digest],
    )
  ).rows;
  if (!rows.length) throw none;
  let projectId: string | null = null;
  if (rows[0]!.project_id !== null) {
    // Every row of this hash is a paper's own: one the person is on is enough.
    if (!userId) throw none;
    const mine = (
      await db.query(
        `select f.project_id from fonts f join project_members m on m.project_id = f.project_id
         where f.digest = $1 and m.user_id = $2 limit 1`,
        [digest, userId],
      )
    ).rows[0];
    if (!mine) throw none;
    projectId = mine.project_id as string;
  }
  const bytes = await store.get(digest);
  if (!bytes) throw none;
  return projectId === null ? { bytes, shared: true } : { bytes, shared: false, projectId };
}

/** `@font-face` rules for fonts, to put in the page's own style sheet. */
export function fontFaceCss(fonts: StoredFont[]): string {
  const quote = (text: string) => `"${text.replace(/["\\\n]/g, '')}"`;
  return fonts
    .map(
      (f) =>
        `@font-face{font-family:${quote(f.family)};font-weight:${f.weight};font-style:${f.style};` +
        `font-display:block;src:url(${fontUrl(f.digest)}) format("woff2")}`,
    )
    .join('\n');
}
