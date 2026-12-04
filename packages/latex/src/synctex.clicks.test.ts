// A double-click at the left edge of a wrapped line of a real PDF: the place leads to the line of
// that line's words, not to where the paragraph ends. The PDF and its SyncTeX are stored
// (synctex.clicks.fixture.json, the way resolve.clicks.fixture.json stores its clicks), so this is
// the real output of TeX for that paper without building it. The viewer's own step from a pixel
// to a point is kept in synctex.spec.ts's double-click tests.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseSyncTeX, toSource } from './synctex.ts';

const fixture = JSON.parse(
  readFileSync(new URL('./synctex.clicks.fixture.json', import.meta.url), 'utf8'),
) as {
  source: string;
  synctex: string;
  points: { word: string; page: number; x: number; y: number; line: number }[];
};

test('the left edge of a wrapped line of the PDF is on the line of its words', () => {
  const sync = parseSyncTeX(fixture.synctex);
  expect(fixture.points.map((p) => p.word)).toEqual(['MARKERA', 'MARKERB']);
  for (const p of fixture.points) {
    expect(fixture.source.split('\n')[p.line - 1]).toContain(p.word);
    expect(toSource(sync, p.page, p.x, p.y)?.line, p.word).toBe(p.line);
  }
});
