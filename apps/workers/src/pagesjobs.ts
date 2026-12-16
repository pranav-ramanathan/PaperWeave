// Pages: the worker's jobs after a build (DESIGN.md 4.4, 4.5). Each reads what a successful build
// stored and stores something more beside it; none builds again. Two jobs so far:
//
// - the look (this file): the paper's page, columns, type and TeX's numbers, learned by
//   learnLook() of @paperweave/latex from the PDF, the prelude's line in the log and the
//   source's headings. A look is keyed by what can change it, so a body edit reuses the last one;
// - the line map (linemap.ts): the lines TeX made of each prose block.
//
// Behind the Pages switch (on unless PAGES=0), like everything of Pages on the server. pagesJobs()
// reads the switch once, when the worker starts, so a wrong value stops the worker there with a
// clear message rather than on every turn of its loop.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import {
  decodeFile,
  learnLook,
  LOOK_VERSION,
  type LookFont,
  type LookPage,
  type PaperLook,
  parsePrelude,
  type SourceHeading,
  sourceHeadings,
  type SourceTheorem,
  sourceTheorems,
} from '@paperweave/latex';
import { type BlobStore, type Db, pagesEnabled, TEXT_FILE, transaction } from '@paperweave/server';
import type pg from 'pg';
import { lineMapNext } from './linemap.ts';

/** What learnLook needs of a PDF: every page's upright text, and the fonts it is set in. */
export type LookPdf = { pages: LookPage[]; fonts: Record<string, LookFont> };

/**
 * Every page's text as pdf.js reads it, with each item's font described. A font is described
 * once pdf.js has loaded it, which it does when it reads a page's drawing operations; those are
 * read only for a page that uses a font not yet seen, so a long paper costs about one pass of
 * text. Rotated and mirrored items (a sideways table, an arXiv stamp) are left out.
 */
export async function lookPdf(bytes: Uint8Array): Promise<LookPdf> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    disableFontFace: true,
    // The font's name and type are among pdf.js's "extra" properties.
    fontExtraProperties: true,
    verbosity: 0,
  });
  const doc = await task.promise;
  // pdf.js names a font "g_d<document>_f<n>", the document counted per process: the font is
  // named "f<n>" here, so the same PDF gives the same look in any process.
  const id = (name: string) => name.replace(/^g_d\d+_/, '');
  try {
    const pages: LookPage[] = [];
    const fonts: Record<string, LookFont> = {};
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const text = await page.getTextContent();
      const items = text.items.filter((item) => 'str' in item);
      if (items.some((it) => !(id(it.fontName) in fonts) && !page.commonObjs.has(it.fontName)))
        await page.getOperatorList();
      for (const it of items) {
        if (id(it.fontName) in fonts) continue;
        let o: { name?: string; type?: string; bold?: boolean; italic?: boolean } = {};
        try {
          if (page.commonObjs.has(it.fontName)) o = page.commonObjs.get(it.fontName);
        } catch {
          // A font pdf.js could not load: described by its id only.
        }
        const style = text.styles[it.fontName];
        const name = (o.name ?? it.fontName).replace(/^[A-Z]{6}\+/, '');
        fonts[id(it.fontName)] = {
          name,
          type: o.type ?? '?',
          bold: !!o.bold || /Bold|Medi|BX|-B\b/i.test(name),
          italic: !!o.italic || /Ital|Obli|TI\d|SL\d|MI\d/i.test(name),
          // A Type 3 font has no ascent or descent (pdf.js gives NaN).
          ascent: Number.isFinite(style?.ascent) ? style.ascent : null,
          descent: Number.isFinite(style?.descent) ? style.descent : null,
        };
      }
      const [x0, y0, x1, y1] = page.view;
      pages.push({
        width: x1 - x0,
        height: y1 - y0,
        rotate: page.rotate,
        items: items
          .filter(
            (it) =>
              it.str.trim() &&
              Math.abs(it.transform[1]) < 0.01 &&
              Math.abs(it.transform[2]) < 0.01 &&
              it.transform[0] > 0 &&
              it.transform[3] > 0,
          )
          .map((it) => ({
            str: it.str,
            x: it.transform[4] - x0,
            y: it.transform[5] - y0,
            w: it.width,
            size: it.transform[3],
            font: id(it.fontName),
          })),
      });
      page.cleanup();
    }
    return { pages, fonts };
  } finally {
    await task.destroy();
  }
}

/** The root file's preamble: everything before \begin{document}. */
const preamble = (src: string) => {
  const at = src.search(/\\begin\s*\{document\}/);
  return at < 0 ? src : src.slice(0, at);
};

/** Files that can change a paper's look without being its text: classes, styles, fonts. */
const LOOK_FILE = /\.(cls|sty|clo|cfg|def|fd|ldf|tfm|vf|pfb|pfa|afm|otf|ttf|ttc|woff2?|map|enc)$/i;

/**
 * What a look depends on, as one key: the look's own version, the toolchain image, the compiler,
 * the root file's name and preamble, the files that preamble reads in by name, and every class,
 * style and font file of the paper. Text after \begin{document} is not in it, so a body edit
 * keeps the key and reuses the look; any edit to the preamble or those files makes a new one.
 */
export function lookKey(
  image: string,
  compiler: string,
  root: string,
  files: { path: string; digest: string }[],
  rootText: string,
): string {
  const head = preamble(rootText);
  const named = new Set(
    [
      ...head.matchAll(
        /\\(?:input|include|usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g,
      ),
    ]
      .flatMap((m) => m[1].split(','))
      .map((n) => n.trim().replace(/^\.\//, '')),
  );
  const read = (path: string) =>
    named.has(path) || named.has(path.replace(/\.(tex|sty)$/i, '')) || LOOK_FILE.test(path);
  const h = createHash('sha256');
  h.update(JSON.stringify([LOOK_VERSION, image, compiler, root, head]));
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)))
    if (f.path !== root && read(f.path)) h.update(`\n${f.path}\0${f.digest}`);
  return h.digest('hex');
}

/**
 * The look of one stored build: its PDF, its log (for the prelude's line) and the source files of
 * its revision (for the headings), by path. Files that are not text are left out.
 */
export async function makeLook(
  name: string,
  pdf: Uint8Array,
  log: string | undefined,
  files: Record<string, Uint8Array>,
): Promise<PaperLook> {
  const headings: SourceHeading[] = [];
  const theorems: SourceTheorem[] = [];
  for (const [path, bytes] of Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!/\.(tex|ltx)$/i.test(path) || !TEXT_FILE.test(path)) continue;
    const decoded = decodeFile(bytes);
    if (!decoded.editable) continue;
    headings.push(...sourceHeadings(decoded.text));
    theorems.push(...sourceTheorems(decoded.text));
  }
  const { pages, fonts } = await lookPdf(pdf);
  const prelude = log === undefined ? undefined : parsePrelude(log);
  return learnLook({ name, pages, fonts, prelude, headings, theorems });
}

/**
 * A job after each build: the look of one project's latest successful build. Returns whether
 * there was one to do. A build whose key an earlier build of the paper already has a look for
 * takes that look; only a new key reads the PDF.
 */
export async function lookNext(pool: pg.Pool, store: BlobStore): Promise<boolean> {
  try {
    return await transaction(
      pool,
      async (db: Db) => {
        const job = (
          await db.query(`select b.*, r.root, r.compiler as revision_compiler from builds b
          join revisions r on r.id = b.revision_id
          where b.status = 'succeeded' and b.pdf_digest is not null
            and b.look_state is null
            -- Only builds of the last day: when the switch goes on, dormant papers are not all
            -- looked at once; they get a look with their next build.
            and b.finished_at > now() - interval '1 day'
            and not exists (select 1 from builds newer
              where newer.project_id = b.project_id and newer.status = 'succeeded'
                and (newer.finished_at, newer.created_at, newer.id) >
                    (b.finished_at, b.created_at, b.id))
          order by b.finished_at desc for update of b skip locked limit 1`)
        ).rows[0];
        if (!job) return false;
        const finish = (state: string, key: string | null, digest: string | null = null) =>
          db.query(
            'update builds set look_state = $2, look_key = $3, look_digest = $4 where id = $1',
            [job.id, state, key, digest],
          );
        // Which step failed, as a fixed word: never the error's own message, which can hold
        // the paper's text.
        let step = 'lookup';
        try {
          if (!job.root) {
            await finish('skipped', null);
            return true;
          }
          const files: { path: string; digest: string }[] = (
            await db.query('select path, digest from revision_files where revision_id = $1', [
              job.revision_id,
            ])
          ).rows;
          const rootFile = files.find((f) => f.path === job.root);
          const rootBytes = rootFile && (await store.get(rootFile.digest));
          if (!rootBytes) throw new Error('missing revision blob');
          const rootText = decodeFile(rootBytes);
          // A root file that is not text the editors can read has no headings or preamble to
          // read either: such a paper gets no look.
          if (!rootText.editable) {
            await finish('skipped', null);
            return true;
          }
          const key = lookKey(
            job.image ?? '',
            job.compiler ?? job.revision_compiler ?? '',
            job.root,
            files,
            rootText.text,
          );
          // An earlier build of this paper with the same key: the same look.
          const hit = (
            await db.query(
              `select look_digest from builds where project_id = $1 and look_key = $2
               and look_state = 'ready' limit 1`,
              [job.project_id, key],
            )
          ).rows[0];
          if (hit) {
            await finish('ready', key, hit.look_digest);
            return true;
          }
          step = 'read';
          const start = performance.now();
          const pdf = await store.get(job.pdf_digest);
          if (!pdf) throw new Error('missing build output');
          const log = job.log_digest ? await store.get(job.log_digest) : undefined;
          const bytes: Record<string, Uint8Array> = {};
          for (const f of files) {
            if (!/\.(tex|ltx)$/i.test(f.path)) continue;
            const b = await store.get(f.digest);
            if (!b) throw new Error('missing revision blob');
            bytes[f.path] = b;
          }
          step = 'look';
          const look = await makeLook(
            job.root,
            pdf,
            log ? Buffer.from(log).toString('utf8') : undefined,
            bytes,
          );
          step = 'store';
          await finish('ready', key, await store.put(gzipSync(JSON.stringify(look))));
          // How long the page waited on it: for a paper of many drawn figures, longer than the
          // build (every page that brings a new font has its drawing read, figures included).
          console.log(`look ${job.id}: ${Math.round(performance.now() - start)} ms`);
        } catch (err) {
          console.error(`look ${job.id} failed at ${step}: ${(err as Error).name}`);
          await finish('failed', null);
        }
        return true;
      },
      0,
    );
  } catch {
    console.error('look transaction failed');
    return false;
  }
}

/**
 * The Pages jobs, one at a time: returns a function that does the next one there is and says
 * whether there was one. Reads the PAGES switch now (it throws on a value that is neither 1 nor
 * 0, so the worker does not start); with Pages off the function never has anything to do.
 */
export function pagesJobs(pool: pg.Pool, store: BlobStore): () => Promise<boolean> {
  if (!pagesEnabled()) return async () => false;
  return async () => (await lookNext(pool, store)) || (await lineMapNext(pool, store));
}
