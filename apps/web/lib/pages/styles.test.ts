// The type of a paper from its look (styles.ts), on the probe's real looks: six papers, among them
// the `article` template. "Within 0.5 pt" is the done test's number: the sizes and line steps the
// page is drawn with, taken back to points, against what the PDF measured.
import { looks } from '../../../../packages/layout/src/fixtures';
import { expect, test } from 'vitest';
import { frameFromLook, headOf } from './sheets';
import type { LookReason } from '@paperweave/latex';
import {
  approximateNote,
  abstractTitleShift,
  faceOf,
  nominal,
  reportOf as servedReport,
  type ServedLook,
  styleVariables,
  stylesFromLook,
} from './styles';

const PT = 72 / 96;
const article = looks['article-basic'];
const reportOf = (f: { report: { what: string; tex: number | null }[] }) => f.report;

test('article: body and headings are the PDF sizes to within 0.5 pt', () => {
  const s = stylesFromLook({ look: article.look, report: reportOf(article) });
  const l = article.look;
  // The body: TeX's nominal size and \baselineskip where the report has them.
  expect(Math.abs(s.body.size * PT - 10.95)).toBeLessThan(0.5);
  expect(Math.abs(s.body.size * PT - l.body.size)).toBeLessThan(0.5);
  expect(Math.abs(s.body.lineH * PT - 13.6)).toBeLessThan(0.5);
  expect(Math.abs(s.body.lineH * PT - l.leading.value!)).toBeLessThan(0.5);
  // The headings are the PDF's: 14.35 pt and 11.96 pt, bold, in the body's own family.
  expect(Math.abs(s.heads[1].size * PT - l.headings.section!.size)).toBeLessThan(0.5);
  expect(Math.abs(s.heads[2].size * PT - l.headings.subsection!.size)).toBeLessThan(0.5);
  expect(s.heads[1].face).toMatchObject({ weight: 700, style: 'normal', exact: true });
  expect(s.heads[1].face.family).toContain('Latin Modern');
  expect(s.heads[1].from).toBe('look');
  expect(s.approximate).toBe(false);
});

test('article: the same numbers as the frame the sheets and the breaker use', () => {
  const frame = frameFromLook({ look: article.look, report: article.report });
  const s = stylesFromLook({ look: article.look, report: article.report });
  expect(s.body.size).toBeCloseTo(frame.size, 6);
  expect(s.body.lineH).toBe(frame.lineH);
  expect(s.heads[1].size).toBeCloseTo(frame.heads[1].size, 6);
  expect(s.heads[2].size).toBeCloseTo(frame.heads[2].size, 6);
  expect(s.heads[1].lineH).toBe(frame.heads[1].lineH);
});

test('a measured subsubsection uses its own small-cap font and size', () => {
  const look = {
    ...article.look,
    headings: {
      ...article.look.headings,
      subsubsection: { ...article.look.headings.subsection, font: 'CMCSC10', size: 9.375 },
    },
  };
  const frame = frameFromLook({ look, report: article.report });
  const styles = stylesFromLook({ look, report: article.report });
  const css = styleVariables(styles);

  expect(frame.heads[3]).toMatchObject({ size: 12.5, lineH: 15 });
  expect(styles.heads[3]).toMatchObject({
    from: 'look',
    size: 12.5,
    lineH: 15,
    face: { smallCaps: true, weight: 400 },
  });
  expect(css['--pg-h4-font']).toMatch(/^"PW Latin Modern Caps"/);
  expect(css['--pg-h4-weight']).toBe('400');
  expect(css['--pg-h4-size']).toBe('12.5px');
  expect(css['--pg-h4-line']).toBe('15px');
  expect(headOf(frame, 4).size).toBe(frame.size);
});

test("a subsubsection in small capitals at the capitals' size is drawn at that size, in small capitals", () => {
  // Times prints "2.3.1. SELF-CITATIONS" with capitals at 10 pt and small capitals at 8: the look
  // gives the 10 pt, and smallCaps (look.test.ts).
  const look = {
    ...article.look,
    headings: {
      ...article.look.headings,
      subsubsection: {
        ...article.look.headings.subsection,
        font: 'NimbusRomNo9L-Regu',
        size: 10,
        smallCaps: true,
      },
    },
  };
  const styles = stylesFromLook({ look, report: article.report });
  expect(styles.heads[3]).toMatchObject({ from: 'look', face: { smallCaps: true } });
  expect(styles.heads[3].size).toBeCloseTo((10 * 96) / 72, 6);
  const css = styleVariables(styles);
  expect(css['--pg-h4-variant']).toBe('small-caps');
  expect(css['--pg-h4-size']).toBe(`${styles.heads[3].size}px`);
});

test('the galley and line breaker take their list margin from the same look', () => {
  const input = {
    look: article.look,
    report: [{ what: 'list indent (\\leftmargini)', tex: 18 }],
  };
  const frame = frameFromLook(input);
  expect(frame.listMargin).toBe(24);
  expect(styleVariables(stylesFromLook(input))['--pg-list']).toBe('24px');
});

test('every heading baseline sits on the body grid when pinned', () => {
  // Pinned (DESIGN 4.5): a heading's block is a whole number of body lines, so the next line's
  // baseline is where TeX put it. The heading's own line box stays within 0.5 pt of 1.2 x size.
  const s = stylesFromLook({ look: article.look, report: article.report });
  for (const h of Object.values(s.heads))
    expect(Math.abs(h.lineH * PT - 1.2 * h.size * PT)).toBeLessThan(0.5);
  // Lengths are multiples of 1/64 px, so they add up in the browser as here.
  for (const n of [s.body.lineH, ...Object.values(s.heads).map((h) => h.lineH)])
    expect(n * 64).toBeCloseTo(Math.round(n * 64), 9);
});

test('other classes: the look decides the face, the capitals and the alignment', () => {
  const ieee = stylesFromLook({ look: looks['ieee-typed'].look });
  expect(ieee.body.face.family).toContain('Termes');
  expect(ieee.heads[1]).toMatchObject({ caps: true, align: 'center' });
  expect(ieee.heads[1].face.smallCaps).toBe(true);
  expect(ieee.heads[2].face.style).toBe('italic');
  expect(ieee.heads[2].face.weight).toBe(400);
  // No small capitals are served beside Times: they are drawn from its capitals.
  expect(styleVariables(ieee)['--pg-caps']).toBeUndefined();

  const ams = stylesFromLook({ look: looks['ams-multifile'].look });
  expect(ams.heads[1].face.smallCaps).toBe(true);
  expect(ams.heads[1].align).toBe('center');

  const lind = stylesFromLook({ look: looks['lind-jepa'].look });
  expect(lind.heads[1].face.weight).toBe(700);
  expect(lind.heads[4].face.weight).toBe(700);
});

test("what the look does not measure is LaTeX's size table, and says so", () => {
  const s = stylesFromLook({ look: article.look, report: article.report });
  // 11 pt class: \small 10, \footnotesize 9.
  expect(s.caption.size * PT).toBeCloseTo(10, 6);
  expect(s.footnote.size * PT).toBeCloseTo(9, 6);
  expect(s.caption.from).toBe('default');
  expect(s.abstract.size * PT).toBeCloseTo(10, 6);
  expect(s.abstract.from).toBe('default');
  expect(s.abstract.indent).toBe(s.abstract.margin);
  expect(styleVariables(s)['--pg-abstract-title-size']).toBeUndefined();
  expect(s.heads[3].from).toBe('default');
  expect(s.heads[3].size * PT).toBeCloseTo(10.95, 6);
  expect(s.heads[4].runIn).toBe(true);
  expect(nominal(10.91)).toBe(11);
  expect(nominal(9.96)).toBe(10);
  expect(nominal(8.97)).toBe(9);
});

test('the CSS uses the measured size and inset of a flush abstract', () => {
  const look = {
    ...article.look,
    abstract: { size: 9.96, leading: 11.96, inset: 24.91, title: { size: 11.96, pitch: 18.59 } },
  };
  const s = stylesFromLook({ look, report: article.report });
  expect(s.abstract.size * PT).toBeCloseTo(9.96, 6);
  expect(s.abstract.lineH * PT).toBeCloseTo(11.96, 2);
  expect(s.abstract.margin * PT).toBeCloseTo(24.91, 2);
  expect(s.abstract.from).toBe('look');
  const css = styleVariables(s);
  expect(css['--pg-abstract-size']).toBe(`${s.abstract.size}px`);
  expect(css['--pg-abstract-margin']).toBe(`${s.abstract.margin}px`);
  expect(css['--pg-abstract-indent']).toBe('0px');
  expect(parseFloat(css['--pg-abstract-title-size']) * PT).toBeCloseTo(11.96, 6);
  expect(s.abstract.title!.pitch * PT).toBeCloseTo(18.59, 2);

  const titleBaseline = 206.18 / PT;
  const firstBaseline = 221.756 / PT;
  const shift = abstractTitleShift(titleBaseline, firstBaseline, s.abstract.title!.pitch);
  expect((titleBaseline + shift) * PT).toBeCloseTo(203.17, 2);
});

test('bitmap fonts and unknown names are approximate, never drawn as if sure', () => {
  expect(stylesFromLook({ look: looks['real-tikz'].look }).approximate).toBe(true);
  expect(faceOf('SomeVendorFace-Bold').exact).toBe(false);
  expect(faceOf('SomeVendorFace-Bold').weight).toBe(700);
});

test('faceOf reads weight, slant and small capitals by shape', () => {
  expect(faceOf('ABCDEF+CMR10')).toMatchObject({ weight: 400, style: 'normal', exact: true });
  expect(faceOf('CMBX12')).toMatchObject({ weight: 700, style: 'normal' });
  expect(faceOf('CMTI10')).toMatchObject({ weight: 400, style: 'italic' });
  expect(faceOf('CMCSC10').smallCaps).toBe(true);
  expect(faceOf('CMTT10').mono).toBe(true);
  expect(faceOf('NimbusRomNo9L-Medi')).toMatchObject({ weight: 700, style: 'normal', exact: true });
  expect(faceOf('NimbusRomNo9L-ReguItal')).toMatchObject({ weight: 400, style: 'italic' });
  expect(faceOf('LMRoman10-Bold').family).toContain('Latin Modern');
  expect(faceOf('TeXGyreHeros-Regular').family).toContain('Heros');
});

test('T1 papers: CM-Super and the EC fonts are Latin Modern, by the same shapes as Computer Modern', () => {
  // `\usepackage[T1]{fontenc}` without lmodern: pdfTeX sets the EC fonts (`ecrm1095`) in
  // CM-Super's Type 1 files, whose names the PDF has (`SFRM1095`). G1-F18: drawn in the app's
  // serif, said to be a stand-in, before.
  const lm = faceOf('CMR10');
  for (const name of ['ABCDEF+SFRM1095', 'SFRM1000', 'ECRM1095'])
    expect(faceOf(name), name).toEqual(lm);
  expect(faceOf('SFBX1440')).toEqual(faceOf('CMBX12'));
  expect(faceOf('SFTI1095')).toEqual(faceOf('CMTI10'));
  expect(faceOf('SFSL1095')).toMatchObject({ style: 'italic', weight: 400, exact: true });
  expect(faceOf('SFBI1095')).toMatchObject({ style: 'italic', weight: 700, exact: true });
  expect(faceOf('SFCC1095')).toEqual(faceOf('CMCSC10'));
  expect(faceOf('SFTT1095')).toEqual(faceOf('CMTT10'));
  expect(faceOf('SFIT1095')).toMatchObject({ mono: true, style: 'italic', exact: true });
  expect(faceOf('SFSS1095')).toEqual(faceOf('CMSS10'));
  expect(faceOf('SFSX1095')).toMatchObject({ weight: 700, exact: true });
  // The whole look of a T1 paper: exact, so the page says nothing of stand-ins.
  const t1 = {
    ...article.look,
    body: { ...article.look.body, font: 'YYDQAJ+SFRM1095' },
    headings: {
      ...article.look.headings,
      section: { ...article.look.headings.section!, font: 'AOHNIC+SFBX1440' },
      subsection: { ...article.look.headings.subsection!, font: 'VWUHPM+SFBX1200' },
    },
  };
  const s = stylesFromLook({ look: t1, report: article.report });
  expect(s.body.face.family).toBe(stylesFromLook({ look: article.look }).body.face.family);
  expect(s.approximate).toBe(false);
  // A name that only starts like one is not taken for it.
  expect(faceOf('SFRMOTHER').exact).toBe(false);
});

test('the variables the style sheet reads', () => {
  const v = styleVariables(stylesFromLook({ look: article.look, report: article.report }));
  for (const k of [
    '--pages-font-body',
    '--pg-size',
    '--pg-line',
    '--pg-list',
    '--pg-caption-size',
    '--pg-abstract-margin',
    '--pg-footnote-size',
    '--pg-h2-font',
    '--pg-h2-weight',
    '--pg-h2-size',
    '--pg-h2-line',
    '--pg-h6-size',
  ])
    expect(v[k], k).toBeTruthy();
  expect(v['--pg-h2-weight']).toBe('700');
  expect(v['--pg-h2-transform']).toBe('none');
  expect(parseFloat(v['--pg-size']!) * PT).toBeCloseTo(10.95, 6);
  // `\textsf` beside Computer Modern is Computer Modern's sans (G1-F27).
  expect(v['--pg-sans']).toMatch(/^"KaTeX_SansSerif"/);
  // `\textsc` beside it is Latin Modern's small capitals, served (F27-SMALLCAPS).
  expect(v['--pg-caps']).toMatch(/^"PW Latin Modern Caps"/);
});

test('the frame carries TeX’s word space for the breaker: the build’s, else Computer Modern’s', async () => {
  const served = (await import('../../../../packages/layout/src/looks/article.json'))
    .default as unknown as ServedLook;
  // The class's look printed its body font's \fontdimen2-4 and 7 (cmr10 at 10 pt): in pixels at
  // the size the body is drawn, a third, a sixth and a ninth of it.
  const f = frameFromLook({ look: served, report: servedReport(served) });
  expect(f.glue).not.toBeNull();
  expect(f.glue!.width / f.size).toBeCloseTo(1 / 3, 4);
  expect(f.glue!.stretch / f.size).toBeCloseTo(1 / 6, 4);
  expect(f.glue!.shrink / f.size).toBeCloseTo(1 / 9, 4);
  expect(f.glue!.extra / f.size).toBeCloseTo(1 / 9, 4);
  // Without the build's numbers, a body in Computer Modern has its glue all the same.
  const cm = frameFromLook({ look: article.look, report: [] });
  expect(cm.glue!.width / cm.size).toBeCloseTo(1 / 3, 6);
  // Times as the build printed it (ptmr7t at 10 pt: 2.5 pt, 1.5 pt, 0.6 pt): not CM's ratios.
  const bp = 72 / 72.27;
  const times = frameFromLook({
    look: { ...article.look, body: { ...article.look.body, font: 'NimbusRomNo9L-Regu' } },
    report: [
      // A report's lengths are PDF points, the body size too (reportOf).
      { what: 'body size (\\f@size, nominal)', tex: 10 * bp },
      { what: 'word space (\\fontdimen2)', tex: 2.5 * bp },
      { what: 'word stretch (\\fontdimen3)', tex: 1.5 * bp },
      { what: 'word shrink (\\fontdimen4)', tex: 0.6 * bp },
      { what: 'extra space (\\fontdimen7)', tex: 0.6 * bp },
    ],
  });
  expect(times.glue!.width / times.size).toBeCloseTo(0.25, 6);
  expect(times.glue!.stretch / times.size).toBeCloseTo(0.15, 6);
  expect(times.glue!.shrink / times.size).toBeCloseTo(0.06, 6);
  // A face nothing is known of: the breaker reads the face's own space (null).
  const unknown = frameFromLook({
    look: { ...article.look, body: { ...article.look.body, font: 'SomethingElse-Regular' } },
    report: [],
  });
  expect(unknown.glue).toBeNull();
});

test("a served look's TeX numbers are PDF points, the body size too (G1-F2)", () => {
  // `article` at 11pt prints \f@size=10.95 (TeX points, as \baselineskip and \parindent are).
  const served = {
    ...article.look,
    confidence: 'high',
    reasons: [],
    usable: true,
    tex: { fsize: 10.95, baselineskip: { width: 13.6 }, parindent: 17 },
  } as unknown as Parameters<typeof servedReport>[0];
  const r = Object.fromEntries(servedReport(served).map((x) => [x.what, x.tex]));
  const bp = 72 / 72.27;
  expect(r['body size (\\f@size, nominal)']).toBeCloseTo(10.95 * bp, 9);
  expect(r['line spacing (\\baselineskip)']).toBeCloseTo(13.6 * bp, 9);
  // So the body is drawn at TeX's 10.95pt, the size pdfTeX set it at: 14.545 px, not 14.6, and
  // the page's text is as wide as TeX's against the PDF's column (0.37% wider before).
  const file = { look: article.look, report: servedReport(served) };
  expect(frameFromLook(file).size).toBeCloseTo((10.95 / 72.27) * 96, 9);
  expect(stylesFromLook(file).body.size).toBeCloseTo((10.95 / 72.27) * 96, 9);
  expect(nominal(r['body size (\\f@size, nominal)']!)).toBe(11);
});

test("a caption's head is set in the slant and weight the PDF printed it in", () => {
  const head = (font: string) =>
    styleVariables(
      stylesFromLook({ look: { ...article.look, captionHead: { font, agree: 1, n: 3 } } }),
    );
  // ICML: "Figure 1." in italic Times; others in bold.
  expect(head('NimbusRomNo9L-ReguItal')).toMatchObject({
    '--pg-cap-head-style': 'italic',
    '--pg-cap-head-weight': '400',
  });
  expect(head('NimbusRomNo9L-Medi')).toMatchObject({
    '--pg-cap-head-style': 'normal',
    '--pg-cap-head-weight': '700',
  });
  // A look made before it found captions says nothing: the head stays as the caption is.
  expect(
    styleVariables(stylesFromLook({ look: article.look }))['--pg-cap-head-style'],
  ).toBeUndefined();
});

test("the paper's \\texttt is in its typewriter font, the one that sets the most characters", () => {
  const font = (name: string, chars: number) => ({ name, type: 'Type1', chars, sizes: [9.96] });
  // icml2027: Times with Courier for \texttt, and a little cmtt in an algorithm.
  const times = stylesFromLook({
    look: {
      ...article.look,
      fonts: [font('NimbusRomNo9L-Regu', 21134), font('NimbusMonL-Regu', 276), font('CMTT10', 66)],
    },
  });
  expect(times.mono?.family).toMatch(
    /^"PW TeX Gyre Cursor", .*, var\(--pw-font-mono\), monospace$/,
  );
  expect(styleVariables(times)['--pg-mono']).toBe(times.mono!.family);
  const cm = stylesFromLook({
    look: { ...article.look, fonts: [font('CMR10', 9000), font('CMTT10', 300)] },
  });
  expect(cm.mono?.family).toMatch(/^"PW Latin Modern Mono"/);
  // A PDF with no typewriter font: \texttt stays in the app's monospace.
  const none = stylesFromLook({ look: { ...article.look, fonts: [font('CMR10', 9000)] } });
  expect(none.mono).toBeUndefined();
  expect(styleVariables(none)['--pg-mono']).toBeUndefined();
});

test('the approximate note says why the look is low, in fixed words, never "this class is new"', () => {
  const base = looks['article-basic'].look as unknown as ServedLook;
  const styles = stylesFromLook({ look: base });
  const noteFor = (reasons: LookReason[]) =>
    approximateNote({ ...base, confidence: 'low', reasons }, styles);
  const expected: Record<LookReason, string> = {
    'bitmap-fonts': 'Approximate layout: this paper is set in bitmap fonts.',
    'few-lines': 'Approximate layout: this paper has too few lines to measure its page from.',
    'columns-change': 'Approximate layout: some pages change their columns.',
    'no-columns': 'Approximate layout: the columns of the text could not be found.',
    'no-prelude': 'Approximate layout: the build did not say how TeX set the page.',
    'prelude-disagrees': 'Approximate layout: the PDF and TeX disagree on the page’s measurements.',
    'vertical-unknown':
      'Approximate layout: where the text starts and ends on the page is not known.',
  };
  for (const [reason, words] of Object.entries(expected) as [LookReason, string][])
    expect(noteFor([reason])).toBe(words);
  // A well-known class whose appendix goes to one column (ICML) is told that, not that it is new.
  expect(noteFor(['columns-change'])).toBe('Approximate layout: some pages change their columns.');
  // Several reasons: the first, as look.ts orders them.
  expect(noteFor(['columns-change', 'prelude-disagrees'])).toBe(expected['columns-change']);
  for (const reasons of Object.keys(expected).map((r) => [r as LookReason]))
    expect(noteFor(reasons)).not.toMatch(/class is new/);
  // A sure look says nothing.
  expect(
    approximateNote(
      { ...base, confidence: 'high', reasons: [] },
      { ...styles, approximate: false },
    ),
  ).toBeNull();
});
