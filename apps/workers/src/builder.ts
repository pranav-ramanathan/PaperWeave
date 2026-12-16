// Takes queued builds from the builds table and builds them in the sandbox.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PRELUDE } from '@paperweave/latex';
import { type BlobStore, cutRevision, type Db, familySql, transaction } from '@paperweave/server';
import type pg from 'pg';
import {
  BBL_BYTES,
  compile,
  type Compiler,
  IMAGE,
  PDF_BYTES,
  readOwn,
  SYNCTEX_BYTES,
} from './compile.ts';

/**
 * Part of every cache key. Builds cached before diagnostics and labels were read as UTF-8 hold
 * garbled file names and keys; bump this when what is read from TeX's output changes.
 * 'utf8-biber': Biber's errors are read now, so a cached failed build lacks its .bib and line.
 * 'utf8-biber-eps': an EPS picture is reported now; a cached good build with a box where one
 * should be said nothing, and a failed XeLaTeX build did not name the file.
 * 'utf8-biber-eps-glyphs': characters the font lacks are reported now; a cached good build
 * that left some out of the PDF said nothing.
 * 'utf8-biber-eps-glyphs-strings': an undefined @string abbreviation is reported now; a cached
 * good build that printed a reference without its journal said nothing.
 * 'utf8-biber-eps-glyphs-strings-forcedate': builds run with FORCE_SOURCE_DATE=1 now, so \today is
 * the revision's date. A PDF built before has the clock's date in it, and the manifest now
 * says FORCE_SOURCE_DATE=1, so it must not be reused as the result of that command.
 * '...-forcedate-unicode': a Unicode build error is in plain words now; a cached failed build
 * kept the raw-character message.
 * '...-forcedate-unicode-nullfont': a stray character in a picture is no longer "Characters not
 * shown"; a cached good build would keep the paper not ready to submit. Both of the last two
 * were applied together, in the change that made the constant say so.
 * '...-nullfont-csname': "Undefined control sequence." names the command now; a cached failed
 * build keeps the bare message.
 * '...-bbl': a paper that reads its own .bbl and has no \bibliography builds now; a cached
 * failed build would keep it failed.
 * '...-ended': "File ended while scanning" names the \input-ed file that ended; a cached failed
 * build keeps naming the root file.
 * '...-ended-unclosed': an environment left open in an \input-ed file is placed in that file; a
 * cached failed build keeps naming the root.
 * '...-group': a brace or group left open is a warning, and a root runaway names no made-up
 * line; a cached silent build is rebuilt.
 * '...-bibentry': a bare _, & or # in a .bib entry names the reference and its .bib line; a cached
 * failed build keeps the sentence about "an entry of a .bib file".
 * '...-minted': a paper that loads minted gets one error that says what to do; a cached failed
 * build keeps the five minted errors.
 * '...-nobib': a paper that names a .bib it does not have, with no .bbl, builds with [?] for its
 * citations and says what is missing; a cached failed build keeps "The bibliography could not
 * be made."
 * '...-merged': one warning per heading for PDF bookmarks, one for font sizes; a LaTeX
 * warning's second line is read.
 * '...-opened': a group or conditional left open by a package is not reported as the paper's;
 * one left open in a file read in is placed in that file.
 * '...-bibsaid': a BibTeX error about a name, a cross reference, the citations or the style says
 * what and where; a cached failed build keeps "The bibliography could not be made."
 * '...-uncited': a bibliography with nothing cited is a warning; a cached build keeps it as an
 * error beside its PDF.
 * '...-uncited-read': the files TeX opened are kept; a cached build has none, so the ZIP of
 * only the files the paper uses could not tell which are unused.
 * '...-uncited-read-madebbl': the .bbl a build read is kept; a cached build has none, so the ZIP
 * of only the files the paper uses would lack the bibliography for a venue that makes none.
 * '...-madebbl-cites': the label of each citation key is read from the .aux (CITE-AUX); a cached
 * build has none, so Pages would draw a citation in a paragraph with a footnote by its key.
 * '...-cites-natbib': natbib's labels are read from the .aux too (CITE-AUX); a cached build has
 * none, so Pages would draw a natbib citation the line map cannot prove by its key.
 * '...-natbib-strict': only natbib's own groups are read as its entries, and their text has TeX's
 * curly quotes and no bare `#%&"` or JavaScript property names; a cached build keeps an alpha
 * label such as `{Wor}20` as natbib's number "Wor", and straight quotes.
 * '...-crefs': the counter `\cref` and `\autoref` name each label by is read from the .aux
 * (ICML-TEXT); a cached build has none, so Pages would draw such a reference by its key.
 */
const TEX_TEXT =
  'utf8-biber-eps-glyphs-strings-forcedate-unicode-nullfont-csname-bbl-ended-unclosed-group-bibentry-minted-nobib-merged-opened-bibsaid-uncited-read-madebbl-cites-natbib-strict-crefs';

/**
 * The key a build is cached under: everything that can change its output. The revision's
 * content, the toolchain, and the prelude TeX runs in front of the root file (prelude.ts): a
 * build made with an older prelude has a log without what the new one prints, and a paper's look
 * is made from that log and then kept through every body edit (pagesjobs.ts lookKey).
 */
export function buildKey(contentKey: string, image: string, prelude = PRELUDE): string {
  return createHash('sha256').update(`${contentKey}:${image}:${TEX_TEXT}:${prelude}`).digest('hex');
}

/**
 * Where each paper's last good build leaves what it made (BUILD_WARM_DIR; empty turns it off).
 * See compile()'s `warm`.
 */
const WARM = process.env.BUILD_WARM_DIR ?? join(tmpdir(), 'paperweave-warm');
/** Papers kept per image; past this the least recently built are removed. */
const WARM_PAPERS = 200;
let warmSwept = false;

/**
 * The folder kept for one paper under one toolchain image, or undefined when warm builds are off
 * or anything about it goes wrong. A new image starts empty: once per process, what an older
 * image made is removed.
 */
export function warmDir(image: string, projectId: string): string | undefined {
  if (!WARM || !/^[0-9a-f-]{36}$/i.test(projectId)) return undefined;
  try {
    const mine = createHash('sha256').update(image).digest('hex').slice(0, 16);
    mkdirSync(WARM, { recursive: true, mode: 0o700 });
    if (!warmSwept) {
      warmSwept = true;
      for (const e of readdirSync(WARM))
        if (e !== mine) rmSync(join(WARM, e), { recursive: true, force: true });
    }
    const dir = join(WARM, mine);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const papers = readdirSync(dir)
      .map((e) => ({ e, at: statSync(join(dir, e)).mtimeMs }))
      .sort((a, b) => a.at - b.at);
    for (const { e } of papers.slice(0, Math.max(0, papers.length - WARM_PAPERS)))
      if (e !== projectId) rmSync(join(dir, e), { recursive: true, force: true });
    return join(dir, projectId);
  } catch {
    return undefined;
  }
}

/**
 * The toolchain image's content ID: part of every cache key, so a new image rebuilds everything.
 * Throws when there is none, or no Docker to ask; what Docker said is in the error, not printed.
 */
export const imageId = () =>
  execFileSync('docker', ['image', 'inspect', IMAGE, '--format', '{{.Id}}'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

/** How often the worker looks again for the image, or for Docker, before it starts. */
export const IMAGE_AGAIN_MS = 15_000;

/** Why there is no image to build in, from `imageId`'s error, in a line for whoever started the worker. */
function noImage(err: unknown): string {
  const again = `Looking again every ${IMAGE_AGAIN_MS / 1000} s.`;
  const e = err as { code?: string; stderr?: string; message?: string };
  if (e.code === 'ENOENT')
    return `Docker is not installed, or not on the PATH, and every build runs in it. ${again}`;
  const said = String(e.stderr || e.message || err)
    .trim()
    .split('\n')[0]!;
  if (/No such (image|object)/i.test(said))
    return `The TeX image ${IMAGE} is not built yet, and no paper is built until it is. Build it from the repository's root with: docker build -t ${IMAGE} infra/tex (or, when Docker's current builder is not the default one: docker build --load -t ${IMAGE} infra/tex). ${again}`;
  return `Docker is not answering, so nothing can be built: is it running? ${again} (Docker said: ${said})`;
}

/**
 * The toolchain image's ID, once there is one. The worker started without it stopped at once, and
 * every build stayed queued: now it says once what is missing (the image, or Docker) and how to
 * make it, again only when that changes, and looks every `IMAGE_AGAIN_MS` until it is there.
 */
export async function waitForImage({
  inspect = imageId,
  wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  say = (line: string) => console.error(line),
}: {
  inspect?: () => string;
  wait?: (ms: number) => Promise<void>;
  say?: (line: string) => void;
} = {}): Promise<string> {
  let said = '';
  for (;;) {
    try {
      const id = inspect();
      if (said) say(`Found the TeX image ${IMAGE}.`);
      return id;
    } catch (err) {
      const line = noImage(err);
      if (line !== said) say(line);
      said = line;
    }
    await wait(IMAGE_AGAIN_MS);
  }
}

/**
 * Take (lock) the queued build to do next. Not the oldest: the one whose requester has had the
 * fewest builds done in the last hour, then the oldest of those, so that one person's many
 * builds do not stand in front of everyone else's. A build is counted once it is done: while it
 * runs it is locked and stays queued. Rows other workers hold are skipped, and so are the papers
 * in `busy`.
 */
export async function takeBuild(
  db: Db,
  busy: string[] = [],
): Promise<
  | { id: string; project_id: string; requested_by: string | null; revision_id: string | null }
  | undefined
> {
  return (
    await db.query(
      `select b.id, b.project_id, b.requested_by, b.revision_id from builds b
       where b.status = 'queued' and b.project_id <> all($1::uuid[])
       order by (select count(*) from builds d
                 where d.requested_by = b.requested_by and d.status <> 'queued'
                   and d.created_at > now() - interval '1 hour'),
                b.created_at
       for update of b skip locked limit 1`,
      [busy],
    )
  ).rows[0];
}

/**
 * Build the next queued build (see `takeBuild`), if there is one. Returns whether there was. The row stays
 * locked for the whole build: if this process dies, the lock goes and another worker takes it.
 *
 * One build of a paper at a time, in this process or any other: two of one paper would share its
 * warm folder. A paper being built holds a lock on its ID for the whole build; a build of it found
 * meanwhile is put back, and the next paper's is taken instead.
 */
export async function buildNext(
  pool: pg.Pool,
  store: BlobStore,
  image: string,
  seconds = 60,
): Promise<boolean> {
  // The row is taken `skip locked`, so nobody waits on it, and this worker is next to the
  // database: it may sit between statements for a whole compile.
  const busy: string[] = [];
  const run = async (db: Db): Promise<boolean | 'busy'> => {
    const job = await takeBuild(db, busy);
    if (!job) return false;
    const free = await db.query('select pg_try_advisory_xact_lock(hashtext($1)) as free', [
      `build-paper:${job.project_id}`,
    ]);
    if (!free.rows[0].free) {
      // Ending this transaction puts the row back for whoever builds the paper now.
      busy.push(job.project_id);
      return 'busy';
    }
    const finish = (fields: Record<string, unknown>) => {
      const names = Object.keys(fields);
      // clock_timestamp(), not now(): the whole build is one transaction, and now() is when
      // it began, which is when the build was picked up, not when it finished.
      return db.query(
        `update builds set finished_at = clock_timestamp(),${names.map((n, i) => `${n} = $${i + 2}`).join(', ')} where id = $1`,
        [job.id, ...Object.values(fields)],
      );
    };

    // A build is always of one revision. Unless a particular one was asked for, that is the paper
    // as it stands now, not as it stood when the build was requested.
    const revisionId: string =
      job.revision_id ?? (await cutRevision(pool, store, job.requested_by, job.project_id)).id;
    const revision = (
      await db.query(
        'select root, compiler, content_key, created_at from revisions where id = $1',
        [revisionId],
      )
    ).rows[0];
    const files = (
      await db.query('select path, digest from revision_files where revision_id = $1', [revisionId])
    ).rows;
    const key = buildKey(revision.content_key, image);
    const common = { revision_id: revisionId, cache_key: key, compiler: revision.compiler, image };

    if (!revision.root) {
      const diagnostics = [{ severity: 'error', message: 'This paper has no root file to build.' }];
      await finish({ ...common, status: 'failed', diagnostics: JSON.stringify(diagnostics) });
      return true;
    }

    // The same inputs give the same output, so an earlier result for this paper is reused.
    // Only builds of this paper and its versions (or of its paper, for a version) are looked at:
    // nothing is ever shared between papers. The key is the revision's content, so a version
    // started from a built revision, or merged to the same text, shows that PDF without a build.
    const hit = (
      await db.query(
        `select id, status, diagnostics, pdf_digest, synctex_digest, bbl_digest, log_digest, labels, cites, read from builds
         where project_id in ${familySql('$1')} and cache_key = $2 and status <> 'queued'
           and not coalesce(timed_out, false)
         order by created_at desc limit 1`,
        [job.project_id, key],
      )
    ).rows[0];
    if (hit) {
      await finish({
        ...common,
        status: hit.status,
        cached_from: hit.id,
        diagnostics: JSON.stringify(hit.diagnostics ?? []),
        pdf_digest: hit.pdf_digest,
        synctex_digest: hit.synctex_digest,
        bbl_digest: hit.bbl_digest,
        log_digest: hit.log_digest,
        labels: hit.labels && JSON.stringify(hit.labels),
        cites: hit.cites && JSON.stringify(hit.cites),
        read: hit.read && JSON.stringify(hit.read),
      });
      return true;
    }

    const work = mkdtempSync(join(tmpdir(), 'paperweave-job-'));
    try {
      for (const f of files) {
        const bytes = await store.get(f.digest);
        if (!bytes) throw new Error(`blob ${f.digest} for ${f.path} is missing`);
        // Paths were checked at import and on rename; they are relative and stay inside the project.
        mkdirSync(dirname(join(work, 'src', f.path)), { recursive: true });
        writeFileSync(join(work, 'src', f.path), bytes);
      }
      const result = await compile(
        join(work, 'src'),
        revision.root,
        join(work, 'out'),
        seconds,
        revision.compiler as Compiler,
        // The PDF is stamped with the moment its revision was cut, so rebuilding it elsewhere
        // from the exported files gives the same bytes.
        Math.floor(new Date(revision.created_at).getTime() / 1000),
        warmDir(image, job.project_id),
      );
      // What compile() kept, read back without following links and no further than its cap.
      const outDir = join(work, 'out');
      const put = async (name: string | undefined, max: number) => {
        const bytes = name ? readOwn(outDir, join(outDir, name), max) : undefined;
        return bytes ? store.put(bytes) : null;
      };
      // The .bbl is kept only if TeX read it in this build (not an empty stand-in, which has no
      // bytes, nor one a warm build left that the paper no longer reads) and it is a sane size.
      const bblName = revision.root.replace(/\.(tex|ltx)$/i, '.bbl');
      const bblBytes = result.bbl
        ? readOwn(outDir, join(outDir, result.bbl), BBL_BYTES)
        : undefined;
      const keepBbl =
        !!result.pdf &&
        !!result.read?.includes(bblName) &&
        !!bblBytes &&
        bblBytes.length > 0 &&
        bblBytes.length < BBL_BYTES;
      await finish({
        ...common,
        status: result.ok ? 'succeeded' : 'failed',
        diagnostics: JSON.stringify(result.diagnostics),
        timed_out: result.timedOut,
        pdf_digest: await put(result.pdf, PDF_BYTES),
        synctex_digest: await put(result.synctex, SYNCTEX_BYTES),
        bbl_digest: keepBbl ? await put(result.bbl, BBL_BYTES) : null,
        log_digest: await store.put(Buffer.from(result.log, 'utf8')),
        labels: result.labels && JSON.stringify(result.labels),
        cites: result.cites && JSON.stringify(result.cites),
        read: result.read && JSON.stringify(result.read),
      });
    } catch (err) {
      // The build machinery itself failed (no Docker, no image). Say so rather than retry forever.
      console.error(`build ${job.id} could not run:`, (err as Error).message);
      const diagnostics = [
        { severity: 'error', message: 'The build service could not run this build. Try again.' },
      ];
      await finish({
        ...common,
        cache_key: null,
        status: 'failed',
        diagnostics: JSON.stringify(diagnostics),
      });
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
    return true;
  };
  for (;;) {
    const done = await transaction(pool, run, 0);
    if (done !== 'busy') return done;
  }
}
