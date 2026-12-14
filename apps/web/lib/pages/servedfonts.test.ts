// The served faces in the page (servedfonts.ts): the faces a look draws in are its body's and
// headings' served ones, once each; loading gives back those not there to draw with (not
// declared, failed, or not in time), and never waits for ever.
import { afterEach, expect, test, vi } from 'vitest';
import { facesOf, fontOf, loadFaces, type WantedFace } from './servedfonts';
import { faceOf, type PageStyles } from './styles';

afterEach(() => vi.useRealTimers());

const head = (font: string) => ({ face: faceOf(font) }) as PageStyles['heads'][1];
const styles = (body: string, heads: string[]) =>
  ({
    body: { face: faceOf(body), size: 13, lineH: 16 },
    heads: Object.fromEntries(heads.map((h, i) => [i + 1, head(h)])),
  }) as unknown as PageStyles;

test('the faces of a look: the body and the headings, served ones only, once each', () => {
  expect(facesOf(undefined)).toEqual([]);
  expect(facesOf(styles('CMR10', ['CMBX12', 'CMBX12', 'CMBX10', 'CMR10', 'CMTI10']))).toEqual([
    { family: 'PW Latin Modern', weight: 400, style: 'normal' },
    { family: 'PW Latin Modern', weight: 700, style: 'normal' },
    { family: 'PW Latin Modern', weight: 400, style: 'italic' },
  ]);
  expect(facesOf(styles('NimbusRomNo9L-Regu', ['NimbusRomNo9L-ReguItal']))).toEqual([
    { family: 'PW TeX Gyre Termes', weight: 400, style: 'normal' },
    { family: 'PW TeX Gyre Termes', weight: 400, style: 'italic' },
  ]);
  // The typewriter face too (\texttt), where the paper has one.
  expect(facesOf({ ...styles('NimbusRomNo9L-Regu', []), mono: faceOf('NimbusMonL-Regu') })).toEqual(
    [
      { family: 'PW TeX Gyre Termes', weight: 400, style: 'normal' },
      { family: 'PW TeX Gyre Cursor', weight: 400, style: 'normal' },
    ],
  );
  // A font the service does not have is drawn in the app's serif: nothing to load for it.
  expect(facesOf(styles('SomethingElse-Regular', []))).toEqual([]);
});

test('the shorthand that asks for a face names the served family, quoted', () => {
  expect(fontOf({ family: 'PW Latin Modern', weight: 700, style: 'italic' })).toBe(
    'italic 700 16px "PW Latin Modern"',
  );
  expect(fontOf({ family: 'PW Latin Modern', weight: 400, style: 'normal' })).toBe(
    '400 16px "PW Latin Modern"',
  );
});

const R: WantedFace = { family: 'PW Latin Modern', weight: 400, style: 'normal' };
const B: WantedFace = { family: 'PW Latin Modern', weight: 700, style: 'normal' };
const I: WantedFace = { family: 'PW Latin Modern', weight: 400, style: 'italic' };
const T: WantedFace = { family: 'PW TeX Gyre Termes', weight: 400, style: 'normal' };
const face = (status: FontFaceLoadStatus) => ({ status }) as FontFace;

test('loading gives back the faces not there: not declared, failed, or broken', async () => {
  const fonts = {
    load: async (font: string) => {
      if (font === fontOf(R)) return [face('loaded')];
      if (font === fontOf(B)) return []; // not declared
      if (font === fontOf(I)) return [face('error')];
      throw new Error('a network error');
    },
  };
  expect(await loadFaces([R, B, I, T], 5000, fonts)).toEqual([B, I, T]);
});

test('a face that does not come in time is given back, and the wait ends', async () => {
  vi.useFakeTimers();
  const fonts = {
    load: (font: string) =>
      font === fontOf(R) ? Promise.resolve([face('loaded')]) : new Promise<FontFace[]>(() => {}),
  };
  const missing = loadFaces([R, B], 5000, fonts);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await missing).toEqual([B]);
});
