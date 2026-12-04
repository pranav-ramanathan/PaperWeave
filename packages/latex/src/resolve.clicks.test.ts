import { readFileSync } from 'node:fs';
import { test, expect } from 'vitest';
import { resolvePoint } from './resolve.ts';

// Recorded clicks on a real build of article-basic (its SyncTeX, its pages' text and the sources,
// in resolve.clicks.fixture.json), each with the answer it must get. Nothing is built: a plain
// unit test, run with the rest.
test('first 20 independent article-basic clicks produce no wrong answers', () => {
  const fixture = JSON.parse(
    readFileSync(new URL('./resolve.clicks.fixture.json', import.meta.url), 'utf8'),
  );
  expect(fixture.points).toHaveLength(20);
  const wrong = [];
  for (const point of fixture.points) {
    const page = fixture.pages[point.page - 1];
    const actual = resolvePoint(
      fixture.sync,
      point.page,
      point.x,
      page.height - point.y,
      page.items,
      fixture.sources,
      { pageHeight: page.height },
    );
    if ('refused' in actual) continue;
    const source = fixture.sources[actual.file];
    const got = {
      file: actual.file,
      kind: actual.kind,
      from: Buffer.byteLength(source.slice(0, actual.from)),
      to: Buffer.byteLength(source.slice(0, actual.to)),
    };
    if (!(['file', 'kind', 'from', 'to'] as const).every((k) => got[k] === point.expected[k]))
      wrong.push({ point, actual: got });
  }
  expect(wrong, JSON.stringify(wrong, null, 2)).toHaveLength(0);
});
