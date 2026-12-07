// The shared fonts made when the worker starts (fontwarm.ts): every standard face is asked for
// once, a few at a time; one that cannot be made is said and left out, and nothing throws; the
// class looks' faces are made before the start returns, the rest after.
import {
  type BlobStore,
  type Db,
  STANDARD_TEX_FONTS,
  standardTexFonts,
  type StoredFont,
} from '@paperweave/server';
import { expect, test } from 'vitest';
import { texFontSpec } from './fonts.ts';
import { AT_ONCE, warmFonts, warmStandardFonts } from './fontwarm.ts';

const db = {} as Db;
const store = {} as BlobStore;
const font = (texName: string) => ({ texName }) as StoredFont;
const tick = () => new Promise((r) => setTimeout(r, 1));

test('the standard faces are each a face of its own: one family, weight and style apiece', () => {
  const seen = new Map<string, string>();
  for (const name of standardTexFonts()) {
    const spec = texFontSpec(name);
    expect(spec, name).toBeDefined();
    // The 10 point face is the one that answers to the family name the page asks for.
    expect(spec!.canonical, name).toBe(true);
    expect(spec!.family, name).toMatch(/^PW /);
    const key = `${spec!.family} ${spec!.weight} ${spec!.style}`;
    expect(seen.get(key), `${name} and ${seen.get(key)} are both ${key}`).toBeUndefined();
    seen.set(key, name);
  }
  // Latin Modern's four, its typewriter's two, its small capitals, and Termes's four come first:
  // the class looks'.
  expect([...seen.keys()].slice(0, STANDARD_TEX_FONTS.first.length)).toEqual([
    'PW Latin Modern 400 normal',
    'PW Latin Modern 700 normal',
    'PW Latin Modern 400 italic',
    'PW Latin Modern 700 italic',
    'PW Latin Modern Mono 400 normal',
    'PW Latin Modern Mono 400 italic',
    'PW Latin Modern Caps 400 normal',
    'PW TeX Gyre Termes 400 normal',
    'PW TeX Gyre Termes 700 normal',
    'PW TeX Gyre Termes 400 italic',
    'PW TeX Gyre Termes 700 italic',
  ]);
});

test('each is asked for once, at most AT_ONCE at a time; one that fails is said, not thrown', async () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
  const asked: string[] = [];
  let now = 0;
  let most = 0;
  const log: string[] = [];
  const got = await warmFonts(
    db,
    store,
    names,
    async (_db, _store, name) => {
      asked.push(name);
      most = Math.max(most, ++now);
      await tick();
      now--;
      if (name === 'c') throw new Error('the image has no c.tfm');
      return name === 'e' ? null : font(name);
    },
    (line) => log.push(line),
  );
  expect(asked.sort()).toEqual(names);
  expect(most).toBe(AT_ONCE);
  expect(got.failed).toEqual(['c']);
  expect(got.none).toEqual(['e']);
  expect(got.stored.sort()).toEqual(names.filter((n) => n !== 'c' && n !== 'e'));
  expect(log).toEqual([
    'font c: could not be made: the image has no c.tfm',
    "font e: not served (not in the image's table, or its licence)",
  ]);
});

test('the start returns once the class looks’ faces are made; the rest follow', async () => {
  const made = new Set<string>();
  let release!: () => void;
  const later = new Promise<void>((r) => (release = r));
  const start = await warmStandardFonts(
    db,
    store,
    async (_db, _store, name) => {
      if (STANDARD_TEX_FONTS.later.includes(name)) await later;
      made.add(name);
      return font(name);
    },
    () => {},
  );
  expect(start.first.stored.sort()).toEqual([...STANDARD_TEX_FONTS.first].sort());
  expect(STANDARD_TEX_FONTS.later.some((n) => made.has(n))).toBe(false);
  release();
  expect((await start.later).stored.sort()).toEqual([...STANDARD_TEX_FONTS.later].sort());
});
