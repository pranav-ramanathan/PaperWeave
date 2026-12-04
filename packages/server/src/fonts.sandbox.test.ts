// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
//
// The font service's storage: a free font of TeX Live is stored once by content hash for every
// paper, a paper's own font is given only to the people on that paper, and migration 0045 adds
// the table without touching anything that was there.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { writeZip } from './archive.ts';
import { blobStore, sha256 } from './blobs.ts';
import {
  fontFaceCss,
  fontFile,
  paperFonts,
  sharedFont,
  sharedFonts,
  storePaperFont,
  storeSharedFont,
  type FontInfo,
} from './fonts.ts';
import { importZip } from './import.ts';
import { migrate } from './migrate.ts';
import { acceptInvitation, invite } from './projects.ts';
import { TEST_ENV, testDb } from './testing.ts';

const store = blobStore(TEST_ENV);
let t: Awaited<ReturnType<typeof testDb>>;
let owner: { id: string };
let editor: { id: string; email: string };
let other: { id: string };
let stranger: { id: string };
let viewer: { id: string; email: string };

beforeAll(async () => {
  t = await testDb();
  owner = await t.signIn('fonts-owner@example.org');
  editor = await t.signIn('fonts-editor@example.org');
  other = await t.signIn('fonts-other@example.org');
  stranger = await t.signIn('fonts-stranger@example.org');
  viewer = await t.signIn('fonts-viewer@example.org');
});
afterAll(() => t.close());

const MAIN = '\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n';
async function paper(
  who: { id: string },
  title: string,
  members: { id: string; email: string }[] = [],
) {
  const zip = await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]);
  const [project] = await importZip(t.pool, store, who.id, zip, title);
  for (const m of members)
    await acceptInvitation(
      t.pool,
      m.id,
      (await invite(t.pool, who.id, project!.id, m.email, 'editor')).token,
    );
  return project!.id as string;
}

const info = (texName: string, extra: Partial<FontInfo> = {}): FontInfo => ({
  texName,
  family: 'PW Latin Modern',
  weight: 400,
  style: 'normal',
  designSize: 10,
  licence: 'gust',
  licenceSource: 'font',
  sourceFile: 'lmroman10-regular.otf',
  notice: 'Copyright 2003, 2009 B. Jackowski and J. M. Nowacki. GUST Font License',
  ...extra,
});
const bytes = (text: string) => Buffer.from(`wOF2 stand-in ${text}`);

test('a free font is stored once by content hash and is the same file for every paper', async () => {
  const a = await paper(owner, 'Shared A');
  const b = await paper(other, 'Shared B');
  const first = await storeSharedFont(t.pool, store, info('cmr10'), bytes('cmr10'));
  const again = await storeSharedFont(t.pool, store, info('cmr10'), bytes('cmr10'));
  expect(first.digest).toBe(sha256(bytes('cmr10')));
  expect(again.digest).toBe(first.digest);
  expect(first.projectId).toBeNull();
  expect(
    (await t.pool.query("select count(*)::int n from fonts where tex_name = 'cmr10'")).rows[0].n,
  ).toBe(1);
  // Both papers' members are given the one file.
  const forA = await paperFonts(t.pool, owner.id, a, ['cmr10', 'cmr9']);
  const forB = await paperFonts(t.pool, other.id, b, ['cmr10']);
  expect(forA.map((f) => f.digest)).toEqual([first.digest]);
  expect(forB.map((f) => f.digest)).toEqual([first.digest]);
  // Anyone may fetch a free font: it is public by its licence. Signed in or not.
  expect((await fontFile(t.pool, store, null, first.digest)).bytes).toEqual(
    new Uint8Array(bytes('cmr10')),
  );
  expect((await fontFile(t.pool, store, stranger.id, first.digest)).shared).toBe(true);
});

test('two workers storing the same free font at once keep one row, and both are given it', async () => {
  // Each worker made its own copy (the same font, made twice: the bytes may differ).
  const [one, two] = await Promise.all([
    storeSharedFont(t.pool, store, info('cmbx10', { weight: 700 }), bytes('cmbx10 one')),
    storeSharedFont(t.pool, store, info('cmbx10', { weight: 700 }), bytes('cmbx10 two')),
  ]);
  expect(two.digest).toBe(one.digest);
  expect([sha256(bytes('cmbx10 one')), sha256(bytes('cmbx10 two'))]).toContain(one.digest);
  expect(
    (await t.pool.query("select count(*)::int n from fonts where tex_name = 'cmbx10'")).rows[0].n,
  ).toBe(1);
  // The file the row names is the one given out.
  expect((await fontFile(t.pool, store, null, one.digest)).shared).toBe(true);
});

test('the shared fonts of some names: those stored, in the order asked, and no paper’s own', async () => {
  const p = await paper(owner, 'Own cmti10');
  await storeSharedFont(t.pool, store, info('cmr10'), bytes('cmr10'));
  await storeSharedFont(t.pool, store, info('cmti10', { style: 'italic' }), bytes('cmti10'));
  await storePaperFont(t.pool, store, owner.id, p, info('cmtt10'), bytes('own cmtt10'));
  const got = await sharedFonts(t.pool, ['cmti10', 'cmtt10', 'cmr10', 'nothing10']);
  expect(got.map((f) => f.texName)).toEqual(['cmti10', 'cmr10']);
  expect(got.every((f) => f.projectId === null)).toBe(true);
});

test('a font under a licence that does not allow sharing is not stored for every paper', async () => {
  for (const licence of ['gpl', 'agpl', 'paper', 'unknown', ''])
    await expect(
      storeSharedFont(t.pool, store, info('utmr8a', { licence }), bytes('utmr8a')),
    ).rejects.toThrow(/not shared/);
  expect(await sharedFont(t.pool, 'utmr8a')).toBeNull();
  // The table says the same, whatever the code does.
  await expect(
    t.pool.query(
      `insert into fonts (tex_name, digest, family, weight, style, design_size, licence, licence_source, source_file)
       values ('x', $1, 'F', 400, 'normal', 10, 'gpl', 'font', 'x.otf')`,
      [sha256(bytes('x'))],
    ),
  ).rejects.toThrow(/fonts_shared_licence/);
});

test("a paper's own font is given only to the people on that paper", async () => {
  const mine = await paper(owner, 'Own fonts', [editor]);
  const own = await storePaperFont(
    t.pool,
    store,
    owner.id,
    mine,
    {
      texName: 'MyFont10',
      family: 'PW MyFont10',
      weight: 400,
      style: 'normal',
      designSize: 10,
      sourceFile: 'MyFont.otf',
      notice: '',
    },
    bytes('paper-private-font'),
  );
  expect(own.projectId).toBe(mine);
  expect(own.licence).toBe('paper');
  // The owner and the editor are on the paper.
  expect((await fontFile(t.pool, store, owner.id, own.digest)).shared).toBe(false);
  expect((await fontFile(t.pool, store, editor.id, own.digest)).bytes).toEqual(
    new Uint8Array(bytes('paper-private-font')),
  );
  expect((await paperFonts(t.pool, editor.id, mine, ['MyFont10'])).map((f) => f.digest)).toEqual([
    own.digest,
  ]);
  // Someone on another paper, someone on no paper, and nobody signed in: "no such font", the same
  // answer as for a hash that is nothing.
  const nothing = await fontFile(t.pool, store, other.id, 'f'.repeat(64)).catch((e) => e);
  for (const who of [other.id, stranger.id, null]) {
    const refused = await fontFile(t.pool, store, who, own.digest).catch((e) => e);
    expect(refused).toMatchObject({ code: 'not_found', message: 'No such font.' });
    expect(refused.message).toBe(nothing.message);
  }
  // And another paper is not shown it among its fonts, or its name.
  const theirs = await paper(other, 'Other paper');
  expect(await paperFonts(t.pool, other.id, theirs, ['MyFont10'])).toEqual([]);
  await expect(paperFonts(t.pool, stranger.id, mine, ['MyFont10'])).rejects.toMatchObject({
    code: 'not_found',
  });
  // A viewer may read the paper's fonts but not add one; nobody off the paper may.
  const watched = await paper(owner, 'Viewed');
  await acceptInvitation(
    t.pool,
    viewer.id,
    (await invite(t.pool, owner.id, watched, viewer.email, 'viewer')).token,
  );
  await expect(
    storePaperFont(
      t.pool,
      store,
      viewer.id,
      watched,
      {
        texName: 'V',
        family: 'V',
        weight: 400,
        style: 'normal',
        designSize: 10,
        sourceFile: 'v.otf',
        notice: '',
      },
      bytes('v'),
    ),
  ).rejects.toMatchObject({ code: 'permission_denied' });
  await expect(
    storePaperFont(
      t.pool,
      store,
      stranger.id,
      mine,
      {
        texName: 'Evil',
        family: 'E',
        weight: 400,
        style: 'normal',
        designSize: 10,
        sourceFile: 'e.otf',
        notice: '',
      },
      bytes('evil'),
    ),
  ).rejects.toMatchObject({ code: 'not_found' });
});

test("a paper's own font does not shadow another paper's, and takes the place of a shared one for its own paper", async () => {
  const p = await paper(owner, 'Shadow');
  const q = await paper(other, 'Shadow other');
  await storeSharedFont(
    t.pool,
    store,
    info('cmr7', { sourceFile: 'lmroman7-regular.otf' }),
    bytes('shared-cmr7'),
  );
  const own = await storePaperFont(
    t.pool,
    store,
    owner.id,
    p,
    {
      texName: 'cmr7',
      family: 'PW cmr7',
      weight: 400,
      style: 'normal',
      designSize: 7,
      sourceFile: 'own.otf',
      notice: '',
    },
    bytes('own-cmr7'),
  );
  expect((await paperFonts(t.pool, owner.id, p, ['cmr7']))[0]!.digest).toBe(own.digest);
  expect((await paperFonts(t.pool, other.id, q, ['cmr7']))[0]!.digest).toBe(
    sha256(bytes('shared-cmr7')),
  );
});

test('the @font-face rules point at the content address and carry no quotes of their own', () => {
  const css = fontFaceCss([
    { ...info('cmr10'), digest: 'a'.repeat(64), projectId: null, family: 'PW "Evil"; x' },
  ]);
  expect(css).toBe(
    `@font-face{font-family:"PW Evil; x";font-weight:400;font-style:normal;font-display:block;src:url(/fonts/tex/${'a'.repeat(64)}) format("woff2")}`,
  );
});

test('migration 0045 only adds a table: what was there is untouched, and dropping it is the way back', async () => {
  const before = async () => ({
    projects: (await t.pool.query('select count(*)::int n from projects')).rows[0].n,
    files: (await t.pool.query('select count(*)::int n from files')).rows[0].n,
    columns: (
      await t.pool.query(
        `select table_name, column_name from information_schema.columns
         where table_schema = 'public' and table_name <> 'fonts' order by 1, 2`,
      )
    ).rows,
  });
  // The database as it was at 0044: no fonts table, 0045 not recorded.
  await t.pool.query('drop table fonts');
  await t.pool.query("delete from schema_migrations where name like '0045%'");
  const old = await before();
  expect(old.projects).toBeGreaterThan(0);
  await migrate(t.pool);
  expect(await before()).toEqual(old);
  expect(
    (await t.pool.query("select count(*)::int n from schema_migrations where name like '0045%'"))
      .rows[0].n,
  ).toBe(1);
  // It is usable, and running the migrations again changes nothing.
  await storeSharedFont(t.pool, store, info('cmr10'), bytes('cmr10'));
  await migrate(t.pool);
  expect((await t.pool.query('select count(*)::int n from fonts')).rows[0].n).toBe(1);
  // The way back: nothing else refers to the table.
  await t.pool.query('drop table fonts');
  expect(await before()).toEqual(old);
  await t.pool.query("delete from schema_migrations where name like '0045%'");
  await migrate(t.pool);
});
