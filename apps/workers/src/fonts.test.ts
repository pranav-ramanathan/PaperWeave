import { brotliDecompressSync } from 'node:zlib';
import { nameTable, readNames, type Tables } from '@paperweave/latex';
import { expect, test } from 'vitest';
import {
  cssFamily,
  makeTexFont,
  packageLicence,
  parseEnc,
  texFontSpec,
  webLicence,
  woff2,
} from './fonts.ts';

test('Times, Computer Modern, Helvetica, Courier and Palatino name their OpenType font in the image', () => {
  const file = (name: string) => texFontSpec(name)?.file;
  // Times (the 8r base and the virtual encodings over it), by PSNFSS and by URW names.
  expect(file('ptmr8r')).toBe('texgyretermes-regular.otf');
  expect(file('ptmr7t')).toBe('texgyretermes-regular.otf');
  expect(file('ptmbi8t')).toBe('texgyretermes-bolditalic.otf');
  expect(file('utmri8a')).toBe('texgyretermes-italic.otf');
  expect(file('phvr8r')).toBe('texgyreheros-regular.otf');
  expect(file('phvbo8r')).toBe('texgyreheros-bolditalic.otf');
  expect(file('pcrr8r')).toBe('texgyrecursor-regular.otf');
  expect(file('pplri8r')).toBe('texgyrepagella-italic.otf');
  // Computer Modern as Latin Modern, at its own design size; Latin Modern by its TeX names.
  expect(file('cmr10')).toBe('lmroman10-regular.otf');
  expect(file('cmbx12')).toBe('lmroman12-bold.otf');
  expect(file('cmti9')).toBe('lmroman9-italic.otf');
  expect(file('cmsl10')).toBe('lmromanslant10-regular.otf');
  expect(file('cmcsc10')).toBe('lmromancaps10-regular.otf');
  expect(file('cmss10')).toBe('lmsans10-regular.otf');
  expect(file('cmtt10')).toBe('lmmono10-regular.otf');
  expect(file('ec-lmr10')).toBe('lmroman10-regular.otf');
  expect(file('t1-lmbx12')).toBe('lmroman12-bold.otf');
  // A subset tag from a PDF's font name does not matter.
  expect(file('ABCDEF+cmr10')).toBe('lmroman10-regular.otf');
});

test('the family names are the ones the type of a look is set in (apps/web/lib/pages/styles.ts)', () => {
  expect(texFontSpec('cmr10')?.family).toBe('PW Latin Modern');
  expect(texFontSpec('cmtt10')?.family).toBe('PW Latin Modern Mono');
  expect(texFontSpec('cmcsc10')?.family).toBe('PW Latin Modern Caps');
  expect(texFontSpec('ptmr8r')?.family).toBe('PW TeX Gyre Termes');
  expect(texFontSpec('phvr8r')?.family).toBe('PW TeX Gyre Heros');
  expect(texFontSpec('pcrr8r')?.family).toBe('PW TeX Gyre Cursor');
  expect(texFontSpec('pplr8r')?.family).toBe('PW TeX Gyre Pagella');
  // Only the 10 point face answers to the family itself; the others by their own name.
  expect(cssFamily(texFontSpec('cmr10')!)).toBe('PW Latin Modern');
  expect(cssFamily(texFontSpec('cmr12')!)).toBe('PW cmr12');
});

test('maths fonts and GPL Type 1 fonts are refused before the image is read', async () => {
  for (const name of ['cmmi10', 'utmr8a-gpl', 'txtt', 'sfrm1095'])
    await expect(makeTexFont(name)).rejects.toThrow(/not a font this service serves/);
});

test('maths fonts, Type 1 only fonts and GPL fonts are not served', () => {
  for (const name of [
    'cmmi10', // maths: KaTeX draws it
    'cmsy10',
    'msbm10',
    'txtt', // GPL
    'sfrm1095', // CM-Super, GPL
    'uzdr', // URW Dingbats, GPL
    'ztmr',
    'LinLibertineT',
    'Arial',
    '',
    'cmr10/../../etc/passwd',
  ])
    expect(texFontSpec(name), name).toBeUndefined();
});

test('the weight and style of each face', () => {
  const look = (n: string) => [texFontSpec(n)?.weight, texFontSpec(n)?.style];
  expect(look('ptmr8r')).toEqual([400, 'normal']);
  expect(look('ptmb8r')).toEqual([700, 'normal']);
  expect(look('ptmri8r')).toEqual([400, 'italic']);
  expect(look('phvro8r')).toEqual([400, 'italic']);
  expect(look('cmbx10')).toEqual([700, 'normal']);
  expect(look('cmsl10')).toEqual([400, 'italic']);
});

const names = (text: string) => new Map([[0, text]]);

test('a font is served only if its own notice names a licence that allows it', () => {
  expect(
    webLicence(
      names(
        'Copyright 2003, 2009 B. Jackowski and J. M. Nowacki. This work is released under the GUST Font License',
      ),
    ),
  ).toBe('gust');
  expect(
    webLicence(names('Copyright (c) 2013 Foo. Licensed under SIL Open Font License, 1.1.')),
  ).toBe('ofl');
  expect(
    webLicence(names('Copyright Michael Sharpe, released under the equivalent LPPL license.')),
  ).toBe('lppl');
  // The nimbus15 files the spike found: AGPL.
  expect(webLicence(names('Copyright 2015 by Michael Sharpe, AGPL'))).toBeUndefined();
  // URW's own: GPL with an exception for PDF files only.
  expect(
    webLicence(
      names(
        'See the file COPYING (GNU General Public License) for license conditions. As a special exception, permission is granted to include this font program in a Postscript or PDF file',
      ),
    ),
  ).toBeUndefined();
  expect(
    webLicence(names('Copyright (c) Taco Hoekwater, 1998. All rights reserved.')),
  ).toBeUndefined();
  expect(webLicence(new Map())).toBeUndefined();
});

const DEBIAN = `Format: https://www.debian.org/doc/packaging-manuals/copyright-format/1.0/

Comment: TeX-Gyre-Pagella
Files:	doc/fonts/tex-gyre/qpl*
 	fonts/opentype/public/tex-gyre/texgyrepagella*
 	source/fonts/tex-gyre/*pagella*
Copyright: Copyright (C) 2006-2018 Bogusław Jackowski and Janusz M. Nowacki
License: GUST-Font-License

Files: fonts/type1/urw/*
Copyright: URW
License: GPL-2+
 With exception.

License: GUST-Font-License
 This work may be distributed and/or modified under the conditions of the LaTeX Project Public License.
`;

test("a font that states no licence itself gets the one the image's package file gives its path", () => {
  const path = '/usr/share/texmf/fonts/opentype/public/tex-gyre/texgyrepagella-regular.otf';
  expect(packageLicence(DEBIAN, path)).toBe('gust');
  expect(packageLicence(DEBIAN, '/usr/share/texmf/fonts/type1/urw/utmr8a.pfb')).toBeUndefined();
  expect(packageLicence(DEBIAN, '/usr/share/texmf/fonts/opentype/other/foo.otf')).toBeUndefined();
  expect(packageLicence('', path)).toBeUndefined();
});

test('an encoding file is read as its glyph names', () => {
  expect(parseEnc('% comment\n/TeXBase1Encoding [\n/.notdef /Euro % x\n/fi\n/A\n] def')).toEqual([
    '.notdef',
    'Euro',
    'fi',
    'A',
  ]);
});

test('the WOFF2 holds every table in one Brotli stream and keeps the renamed names', () => {
  const tables: Tables = new Map([
    ['head', Buffer.alloc(54)],
    ['name', nameTable(new Map([[1, 'PW Latin Modern']]))],
    ['hmtx', Buffer.from([0, 1, 0, 2])],
  ]);
  const packed = woff2(0x4f54544f, tables);
  expect(packed.toString('latin1', 0, 4)).toBe('wOF2');
  expect(packed.readUInt16BE(12)).toBe(3);
  expect(packed.length % 4).toBe(0);
  expect(packed.readUInt32BE(8)).toBe(packed.length);
  const compressed = packed.readUInt32BE(20);
  // The compressed stream follows the directory; padding follows it.
  const at =
    packed.length - compressed - (packed.length - 48 - compressed - directoryLength(packed));
  const stream = packed.subarray(at, at + compressed);
  const total = [...tables.values()].reduce((n, t) => n + t.length, 0);
  const all = brotliDecompressSync(stream);
  expect(all.length).toBe(total);
  // Tables are in tag order: head, hmtx, name.
  expect(readNames(all.subarray(54 + 4))).toEqual(new Map([[1, 'PW Latin Modern']]));
});

/** The length of a WOFF2 table directory of tables with known tags, none transformed. */
function directoryLength(packed: Buffer): number {
  let at = 48;
  for (let i = 0; i < packed.readUInt16BE(12); i++) {
    const flag = packed[at++]!;
    if ((flag & 63) === 63) at += 4;
    while (packed[at++]! & 0x80);
  }
  return at - 48;
}
