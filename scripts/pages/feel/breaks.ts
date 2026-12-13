// Criterion 16 of the feel check: how often the page's own line breaker, as it breaks a paragraph
// while it is typed in, ends its lines where TeX does. Where they differ, the paragraph rebreaks
// when the build lands (the page swaps its lines for TeX's), and the person sees it jump.
//
// Unit-level: no browser. The paragraphs and TeX's line ends are a build's line map (its `exact`
// blocks, each line's end in the source); the setting is what the page makes of the build's look
// (`frameFromLook`, apps/web/lib/pages/sheets.ts); the breaker is the page's own (`breakText`,
// apps/web/lib/pages/lines.ts, with the policy the page uses, `tex`), given the widths TeX's own
// font tables give (the served faces carry TeX's advances, so the canvas measures the same).
//
// Measured: body paragraphs whose source is plain words (no command, maths, brace, dash or quote
// ligature, whose drawn text the source alone does not tell) and whose lines are set at the
// column's full width (not a quotation or an abstract set in). The rest are counted as skipped.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { breakText, type Para } from '../../../apps/web/lib/pages/lines.ts';
import { frameFromLook } from '../../../apps/web/lib/pages/sheets.ts';
import type { BlockLines } from '../../../packages/latex/src/linemap.ts';
import { type FontTable, TableMetrics } from '../../../packages/layout/src/metrics.ts';

const METRICS = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'packages',
  'layout',
  'src',
  'fixtures',
  'metrics',
);
const table = (name: string) =>
  JSON.parse(readFileSync(join(METRICS, `${name}.json`), 'utf8')) as FontTable;

/** TeX's font table for a body face the look names (the PDF's font name). */
export function tfmOf(font: string): string | null {
  if (/Nimbus\w*Rom|Times|Termes|ptm/i.test(font)) return 'ptmr7t';
  if (/^(?:[A-Z]{6}\+)?(?:CMR|LMRoman|LMR)/i.test(font)) return 'cmr10';
  return null;
}

/** The look as a build serves it (`/builds/:id/look`). */
export type ServedLook = Parameters<typeof frameFromLook>[0];

export type Agreement = {
  /** Body paragraphs measured, and those whose every line end is TeX's. */
  paragraphs: number;
  same: number;
  /** Blocks of the map not measured, and why. */
  skipped: Record<string, number>;
  /** Each paragraph that differs: its first words, TeX's ends and the page's. */
  differ: string[];
};

/** Source text to the paragraph's text as the page holds it, with each source offset's place. */
function paraOf(src: string): { text: string; at: number[] } | null {
  if (/[\\$%{}&#^_]|--|``|''/.test(src)) return null;
  let text = '';
  const at: number[] = [];
  let space = false;
  for (let i = 0; i < src.length; i++) {
    at.push(text.length);
    const c = src[i]!;
    if (/\s/.test(c)) {
      space = text.length > 0;
      continue;
    }
    if (space) text += ' ';
    space = false;
    at[i] = text.length;
    text += c === '~' ? '\u00a0' : c;
  }
  at.push(text.length);
  return { text, at };
}

/**
 * The agreement of the page's breaker with TeX's lines, over every body paragraph of a build:
 * `source` is the root file's text as built, `blocks` its line map's blocks, `look` its served look.
 */
export function agreement(
  source: string,
  file: string,
  blocks: BlockLines[],
  look: ServedLook,
): Agreement {
  const out: Agreement = { paragraphs: 0, same: 0, skipped: {}, differ: [] };
  const skip = (why: string) => (out.skipped[why] = (out.skipped[why] ?? 0) + 1);
  const frame = frameFromLook(look);
  const tfm = tfmOf(look.look.body.font);
  if (!tfm) {
    skip(`no font table for ${look.look.body.font}`);
    return out;
  }
  const metrics = new TableMetrics([table(tfm)]);
  // The canvas measures the served face drawn at the frame's size, in pixels. Its space is TeX's
  // (\fontdimen2), which the font table has no character for (its slot 32 is another glyph); TeX
  // neither kerns nor ligates across a space.
  const space = metrics.space({ name: tfm, size: 1 }).width;
  const measure = (text: string, font: string) =>
    text
      .split(/[ \u00a0]/)
      .reduce(
        (w, word, i) => w + (i ? space : 0) + metrics.width(word, { name: font, size: 1 }),
        0,
      ) * frame.size;
  const PX = 96 / 72;
  const colLeft = (x: number) =>
    frame.cols === 1 || x < (frame.x + frame.colW + frame.colGap / 2) / PX;
  for (const b of blocks) {
    if (b.file !== file) continue;
    if (b.confidence !== 'exact' || !b.lines.length) {
      skip('not proven by the map');
      continue;
    }
    if (b.kind !== 'para') {
      skip('a list item');
      continue;
    }
    // Set at the column's full width: every line's box starts at a column's left edge.
    const first = b.lines[0]!;
    const left = colLeft(first.x) ? frame.x / PX : (frame.x + frame.colW + frame.colGap) / PX;
    const full = b.lines.every(
      (l) =>
        Math.abs(l.x - (colLeft(l.x) ? frame.x / PX : (frame.x + frame.colW + frame.colGap) / PX)) <
        1,
    );
    if (!full || Math.abs(first.x - left) >= 1) {
      skip('set in from the column (a quotation, the abstract)');
      continue;
    }
    const src = source.slice(b.from, b.to);
    const p = paraOf(src);
    if (!p || !p.text) {
      skip('not plain words');
      continue;
    }
    const para: Para = { text: p.text, runs: [{ from: 0, to: p.text.length, font: tfm }] };
    const indent = (first.lead ?? 0) > 1 ? frame.indent : 0;
    const set = { width: frame.colW, indent, justify: true, space: frame.glue };
    const live = breakText(para, set, measure, {
      policy: 'tex',
      tex: frame.texBreaks,
      overfull: () => false,
    }).lines;
    const tex = b.lines
      .slice(0, -1)
      .map((l) => [p.at[(l.next ?? l.to) - b.from]!, l.hyphen] as const);
    const ours = live.slice(0, -1).map((l) => [l.to, l.hyphen] as const);
    out.paragraphs++;
    const same =
      tex.length === ours.length &&
      tex.every((t, i) => t[0] === ours[i]![0] && t[1] === ours[i]![1]);
    if (same) out.same++;
    else {
      const word = (o: number) => p.text.slice(o, o + 12).split(' ')[0];
      out.differ.push(
        `"${p.text.slice(0, 30)}…": TeX's lines start ${tex.map((t) => word(t[0])).join(' | ')}; the page's ${ours.map((t) => word(t[0])).join(' | ')}`,
      );
    }
  }
  return out;
}
