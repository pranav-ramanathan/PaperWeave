// Pages: the shared fonts made when the worker starts (DESIGN 4.4, D4). The page draws a paper in
// the font service's copies of TeX's fonts ("PW Latin Modern", ...), declared to it by
// `/fonts/tex/faces.css`. Nothing made them before: the page fell back to whatever Latin Modern
// the machine had installed, and on a machine without one (a CI runner, most people's) to the
// app's own serif, measured and drawn wider than TeX's.
//
// The standard faces (STANDARD_TEX_FONTS of @paperweave/server) are made from the TeX image once
// and kept, shared by every paper: a worker that finds them stored does nothing more than ask.
// The faces of the checked-in class looks are made before the worker says it is ready, so that a
// page opened after that finds them; the other standard families just after. Two workers starting
// together each make what is missing, and the store keeps the first of each (`storeSharedFont`
// inserts on conflict nothing and reads back what is there), so the end is the same.
//
// A font that cannot be made (not in the image, a licence that does not allow it) is said in the
// log and left out: the page then draws that face in its stand-in and says so (D7). Nothing here
// stops the worker. Behind the Pages switch (on unless PAGES=0), like every Pages job.
import { type BlobStore, type Db, STANDARD_TEX_FONTS, type StoredFont } from '@paperweave/server';
import { ensureTexFont } from './fonts.ts';

/** How many fonts are read out of the image at once (each is one sandboxed command). */
export const AT_ONCE = 4;

export type Warmed = { stored: string[]; none: string[]; failed: string[] };

type Ensure = (db: Db, store: BlobStore, texName: string) => Promise<StoredFont | null>;

/** Make (or find) the shared fonts of these TeX names, `AT_ONCE` at a time. Never throws. */
export async function warmFonts(
  db: Db,
  store: BlobStore,
  names: readonly string[],
  ensure: Ensure = ensureTexFont,
  log: (line: string) => void = console.error,
): Promise<Warmed> {
  const out: Warmed = { stored: [], none: [], failed: [] };
  let next = 0;
  const one = async () => {
    for (let i = next++; i < names.length; i = next++) {
      const name = names[i]!;
      try {
        if (await ensure(db, store, name)) out.stored.push(name);
        else {
          out.none.push(name);
          log(`font ${name}: not served (not in the image's table, or its licence)`);
        }
      } catch (err) {
        out.failed.push(name);
        log(`font ${name}: could not be made: ${(err as Error).message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, names.length) }, one));
  return out;
}

/**
 * The worker's start: the class looks' faces now, the rest in the background. Returns once the
 * first are made (or found); the promise of the rest is given back for whoever wants to wait.
 */
export async function warmStandardFonts(
  db: Db,
  store: BlobStore,
  ensure: Ensure = ensureTexFont,
  log: (line: string) => void = console.error,
): Promise<{ first: Warmed; later: Promise<Warmed> }> {
  const first = await warmFonts(db, store, STANDARD_TEX_FONTS.first, ensure, log);
  const later = warmFonts(db, store, STANDARD_TEX_FONTS.later, ensure, log);
  return { first, later };
}
