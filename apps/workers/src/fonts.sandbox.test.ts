// Needs Docker and the TeX image. Run: SANDBOX=1 vitest run apps/workers/src/fonts.sandbox.test.ts
//
// The font service, on the fonts really in the TeX image: every family it serves says its
// licence in its own files; a font it must not serve is refused by that check; and the web font
// that comes out, loaded in Chromium, sets the advances, kerns and ligatures of the `.tfm` TeX
// used (within 0.01 pt), where the file as it is in the image does not.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseTfm, readNames, readSfnt, type Tfm } from '@paperweave/latex';
import { afterAll, describe, expect, test } from 'vitest';
import { sandbox } from './compile.ts';
import { makeTexFont, packageLicence, texFontSpec, webLicence } from './fonts.ts';

const RUN = process.env.SANDBOX === '1';
const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A file of the image, as bytes. */
async function fromImage(shell: string): Promise<Buffer> {
  const dir = mkdtempSync(join(tmpdir(), 'paperweave-fontsb-'));
  made.push(dir);
  const { output } = await sandbox(dir, ['sh', '-c', `${shell} | base64 -w0`], 60);
  return Buffer.from(output.trim().split('\n').at(-1)!, 'base64');
}

/** The TeX fonts of the served families, one per OpenType file the service can make. */
const FACES = [
  ...['ptmr8r', 'ptmb8r', 'ptmri8r', 'ptmbi8r'],
  ...['phvr8r', 'phvb8r', 'phvro8r', 'phvbo8r'],
  ...['pcrr8r', 'pcrb8r', 'pcrro8r', 'pcrbo8r'],
  ...['pplr8r', 'pplb8r', 'pplri8r', 'pplbi8r'],
  ...[
    'cmr10',
    'cmbx10',
    'cmti10',
    'cmbxti10',
    'cmsl10',
    'cmcsc10',
    'cmss10',
    'cmssbx10',
    'cmssi10',
  ],
  ...['cmtt10', 'cmitt10', 'ec-lmr10', 'cmr12', 'cmr8'],
];

describe.skipIf(!RUN)('the font service on the TeX image', () => {
  test(
    'every font served states a licence that allows it, and the table of them',
    { timeout: 600_000 },
    async () => {
      const rows: string[] = [];
      for (const tex of FACES) {
        const made = await makeTexFont(tex);
        expect(['gust', 'lppl', 'ofl']).toContain(made.licence);
        rows.push(
          `${made.spec.file}\t${made.licence}\t${made.licenceSource}\t${made.notice.slice(0, 110)}`,
        );
        // The advances TeX set, within 0.01 pt at the design size.
        expect(made.report.maxAdvanceDiffPt, tex).toBeLessThan(0.01);
        expect(made.report.mapped, tex).toBeGreaterThan(100);
        expect(made.woff2.toString('latin1', 0, 4)).toBe('wOF2');
      }
      console.log(`LICENCES\n${[...new Set(rows)].join('\n')}`);
    },
  );

  test('a font whose own notice is the AGPL is refused: nimbus15 (ztm-Reg.otf)', async () => {
    const otf = await fromImage('cat "$(kpsewhich ztm-Reg.otf)"');
    const names = readNames(readSfnt(otf).tables.get('name'));
    expect(names.get(0)).toMatch(/AGPL/);
    expect(webLicence(names)).toBeUndefined();
    expect(packageLicence('', '/x/ztm-Reg.otf')).toBeUndefined();
    // And no TeX font name leads to it.
    expect(texFontSpec('ztmr')).toBeUndefined();
  });

  test('maths fonts and GPL Type 1 fonts are refused before the image is read', async () => {
    for (const name of ['cmmi10', 'utmr8a-gpl', 'txtt', 'sfrm1095'])
      await expect(makeTexFont(name)).rejects.toThrow(/not a font this service serves/);
  });

  test('a TeX font the image does not have is an error, not a made-up font', async () => {
    await expect(makeTexFont('cmr11')).rejects.toThrow(/image has no/);
  });

  describe('in Chromium', () => {
    const SAMPLES = ['cmr10', 'cmbx12', 'ec-lmr10', 'ptmr8r', 'phvr8r', 'pcrr8r', 'pplr8r'];
    test(
      'advances, kerns and ligatures equal the .tfm within 0.01 pt',
      { timeout: 300_000 },
      async () => {
        const { chromium } = await import('@playwright/test');
        const browser = await chromium.launch();
        try {
          const page = await browser.newPage();
          await page.setContent('<!doctype html><meta charset="utf-8"><canvas></canvas>');
          for (const tex of SAMPLES) {
            const font = await makeTexFont(tex);
            const tfm: Tfm = parseTfm(await fromImage(`cat "$(kpsewhich ${font.spec.tex}.tfm)"`));
            const letters = [...tfm.widths.keys()].filter((c) =>
              /[A-Za-z]/.test(String.fromCharCode(c)),
            );
            const chars = letters.map((c) => String.fromCharCode(c));
            const kerned = [...tfm.kerns]
              .map(([key, v]) => [...key.split(' ').map(Number), v] as [number, number, number])
              .filter(([a, b]) => letters.includes(a) && letters.includes(b));
            // Pairs TeX neither kerns nor joins: a font that kerns them differently shows.
            const plain = letters
              .slice(0, 26)
              .flatMap((a) => letters.slice(0, 26).map((b) => [a, b] as const))
              .filter(([a, b]) => !tfm.kerns.has(`${a} ${b}`) && !tfm.ligs.has(`${a} ${b}`));
            const joined = [...tfm.ligs]
              .filter(([key, to]) => to >= 0 && tfm.widths.has(to))
              .map(([key, to]) => [...key.split(' ').map(Number), to] as [number, number, number])
              .filter(([a, b]) => letters.includes(a) && letters.includes(b));
            const measured = await page.evaluate(
              async (job) => {
                const bytes = Uint8Array.from(atob(job.woff2), (c) => c.charCodeAt(0));
                const face = new FontFace('PWTest', bytes.buffer);
                await face.load();
                document.fonts.add(face);
                const ctx = document.querySelector('canvas')!.getContext('2d')!;
                ctx.font = '1000px "PWTest"';
                const w = (s: string) => ctx.measureText(s).width;
                return {
                  family: face.family,
                  chars: job.chars.map(w),
                  kerns: job.kerned.map(
                    ([a, b]) =>
                      w(String.fromCharCode(a, b)) -
                      w(String.fromCharCode(a)) -
                      w(String.fromCharCode(b)),
                  ),
                  plain: job.plain.map(
                    ([a, b]) =>
                      w(String.fromCharCode(a, b)) -
                      w(String.fromCharCode(a)) -
                      w(String.fromCharCode(b)),
                  ),
                  joined: job.joined.map(([a, b]) => w(String.fromCharCode(a, b))),
                };
              },
              {
                woff2: font.woff2.toString('base64'),
                chars,
                kerned: kerned.map(([a, b]) => [a, b]),
                plain,
                joined: joined.map(([a, b]) => [a, b]),
              },
            );
            // 1 px at 1000 px is 1/1000 em: 0.01 pt at the 10 pt design size.
            const limit = (0.01 / tfm.designSize) * 1000;
            letters.forEach((c, i) => {
              const diff = Math.abs(measured.chars[i]! - tfm.widths.get(c)! * 1000);
              expect(diff, `${tex} advance of ${chars[i]}`).toBeLessThanOrEqual(limit);
            });
            kerned.forEach(([a, b, k], i) => {
              const diff = Math.abs(measured.kerns[i]! - k * 1000);
              expect(diff, `${tex} kern ${String.fromCharCode(a, b)}`).toBeLessThanOrEqual(limit);
            });
            measured.plain.forEach((k, i) =>
              expect(
                Math.abs(k),
                `${tex} unkerned ${plain[i]!.map((c) => String.fromCharCode(c))}`,
              ).toBeLessThanOrEqual(limit),
            );
            joined.forEach(([a, b, to], i) => {
              const diff = Math.abs(measured.joined[i]! - tfm.widths.get(to)! * 1000);
              expect(diff, `${tex} ligature ${String.fromCharCode(a, b)}`).toBeLessThanOrEqual(
                limit,
              );
            });
            console.log(
              `${tex}: ${letters.length} advances, ${kerned.length} kerns, ${plain.length} unkerned pairs, ${joined.length} ligatures within ${limit.toFixed(2)} units of the .tfm`,
            );
          }
        } finally {
          await browser.close();
        }
      },
    );
  });
});
