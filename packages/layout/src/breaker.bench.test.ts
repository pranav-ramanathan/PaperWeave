// The breaker's budget (DESIGN 4.2, "Where the work runs"): the caret's paragraph is broken in
// the keystroke's own task, so a paragraph of 120 words must break in 1 ms (median). Measured
// three ways: the breaker on items already built; items plus breaker from words, which is what a
// keystroke costs (hyphenation points are memoised per word, as they are across keystrokes;
// widths are not); and with the lines above a caret frozen.
import { describe, expect, test } from 'vitest';
import { breakParagraph, type BreakPolicy } from './breaker.ts';
import { paragraphs } from './fixtures/index.ts';
import ptmr7t from './fixtures/metrics/ptmr7t.json';
import ptmri7t from './fixtures/metrics/ptmri7t.json';
import { hyphenateEnglish } from './hyphenate.ts';
import { paragraphItems, type WordInput } from './items.ts';
import { type FontTable, TableMetrics } from './metrics.ts';

const metrics = new TableMetrics([ptmr7t, ptmri7t] as unknown as FontTable[]);
const FONT: Record<string, string> = {
  'NimbusRomNo9L-Regu': 'ptmr7t',
  'NimbusRomNo9L-ReguItal': 'ptmri7t',
};

// 120 words of the CVPR paper's own prose, in its column, with its parameters.
const WIDTH = 237.13594;
const PARAMS = { tolerance: 9999, pretolerance: 100, emergencystretch: 30 };
const words: WordInput[] = [];
let at = 0;
for (const p of paragraphs['lind-jepa'])
  for (const w of p.words) {
    if (words.length === 120 || w.runs.some((r) => !(r.f in FONT))) continue;
    const text = w.runs.map((r) => r.t).join('');
    words.push({
      runs: [{ text, font: { name: FONT[w.runs[0]!.f]!, size: 10 } }],
      from: at,
      to: at + text.length,
    });
    at += text.length + 1;
  }
const options = { metrics, hyphenate: hyphenateEnglish, indent: 0 };

function median(f: () => void, runs = 300): number {
  for (let i = 0; i < 30; i++) f(); // warm up the JIT
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    f();
    t.push(performance.now() - t0);
  }
  t.sort((a, b) => a - b);
  return t[Math.floor(t.length / 2)]!;
}

describe('120 words in 1 ms', () => {
  test('the paragraph is 120 words and breaks into a dozen lines', () => {
    expect(words).toHaveLength(120);
    const r = breakParagraph(paragraphItems(words, options), WIDTH, { params: PARAMS });
    expect(r.lines.length).toBeGreaterThan(10);
  });

  for (const policy of ['tex', 'first-fit'] as BreakPolicy[]) {
    test(`${policy}: break, and build the items and break, each under 1 ms median`, () => {
      const items = paragraphItems(words, options);
      const breakOnly = median(() => breakParagraph(items, WIDTH, { policy, params: PARAMS }));
      const whole = median(() =>
        breakParagraph(paragraphItems(words, options), WIDTH, { policy, params: PARAMS }),
      );
      // Also with the lines above a caret in the middle frozen, as while typing.
      const all = breakParagraph(items, WIDTH, { policy, params: PARAMS });
      const frozen = all.lines.slice(0, all.lines.length >> 1).map((l) => l.end);
      const typing = median(() => breakParagraph(items, WIDTH, { policy, params: PARAMS, frozen }));
      console.log(
        `${policy}, 120 words: break ${breakOnly.toFixed(3)} ms, items + break ${whole.toFixed(3)} ms, half frozen ${typing.toFixed(3)} ms (medians)`,
      );
      expect(breakOnly).toBeLessThan(1);
      expect(whole).toBeLessThan(1);
      expect(typing).toBeLessThan(1);
    });
  }
});
