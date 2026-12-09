// The served faces' declarations (route.ts): behind the switch; the standard faces that are
// stored, as `@font-face` rules at their content addresses; not kept by the browser until all are
// stored, and an hour once they are; asked again with the same tag, "not changed".
import type { StoredFont } from '@paperweave/server';
import { afterEach, expect, test, vi } from 'vitest';

const state = vi.hoisted(() => ({ stored: [] as string[], asked: [] as string[][] }));
vi.mock('@paperweave/server', async (original) => ({
  ...(await original<typeof import('@paperweave/server')>()),
  sharedFonts: async (_db: unknown, names: string[]) => {
    state.asked.push(names);
    return names
      .filter((n) => state.stored.includes(n))
      .map(
        (n) =>
          ({
            texName: n,
            digest: n.padEnd(64, '0'),
            family: n.startsWith('cm') ? 'PW Latin Modern' : 'PW TeX Gyre Termes',
            weight: /bx|b8r|bi8r/.test(n) ? 700 : 400,
            style: /ti|ri8r|bi8r|itt|ro8r|bo8r/.test(n) ? 'italic' : 'normal',
          }) as StoredFont,
      );
  },
}));
vi.mock('../../../../lib/server', async (original) => ({
  ...(await original<typeof import('../../../../lib/server')>()),
  db: () => ({}),
}));

const { standardTexFonts } = await import('@paperweave/server');
const { GET } = await import('./route.ts');
const get = (headers: Record<string, string> = {}) =>
  GET(new Request('http://localhost/fonts/tex/faces.css', { headers }));

afterEach(() => {
  vi.unstubAllEnvs();
  state.stored = [];
  state.asked = [];
});

test('with the Pages switch off (PAGES=0) there is no such route', async () => {
  vi.stubEnv('PAGES', '0');
  expect((await get()).status).toBe(404);
  expect(state.asked).toEqual([]);
});

test('the standard faces that are stored, as @font-face rules; not kept until all are', async () => {
  vi.stubEnv('PAGES', '1');
  state.stored = ['cmr10', 'cmbx10'];
  const res = await get();
  expect(res.status).toBe(200);
  expect(state.asked).toEqual([standardTexFonts()]);
  expect(res.headers.get('content-type')).toBe('text/css; charset=utf-8');
  expect(res.headers.get('cache-control')).toBe('no-cache, must-revalidate');
  const css = await res.text();
  expect(css.match(/@font-face/g)).toHaveLength(2);
  expect(css).toContain(
    `@font-face{font-family:"PW Latin Modern";font-weight:700;font-style:normal;font-display:block;src:url(/fonts/tex/${'cmbx10'.padEnd(64, '0')}) format("woff2")}`,
  );
});

test('once all are stored, kept for an hour; asked again with its tag, "not changed"', async () => {
  vi.stubEnv('PAGES', '1');
  state.stored = standardTexFonts();
  const res = await get();
  expect(res.headers.get('cache-control')).toBe('public, max-age=3600');
  expect((await res.text()).match(/@font-face/g)).toHaveLength(standardTexFonts().length);
  const tag = res.headers.get('etag')!;
  expect(tag).toMatch(/^"[0-9a-f]{32}"$/);
  const again = await get({ 'if-none-match': tag });
  expect(again.status).toBe(304);
  expect(await again.text()).toBe('');
  // One more stored is another answer, with another tag.
  state.stored = ['cmr10'];
  expect((await get({ 'if-none-match': tag })).status).toBe(200);
});
