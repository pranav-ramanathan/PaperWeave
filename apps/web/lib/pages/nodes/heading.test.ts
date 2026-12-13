import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { provisional } from '../numbers';
import { agrees, arrivals, GAP_EM, headingNumbers, numberGapOf, structureOf } from './heading';

// The number a heading is drawn with: P19's count of the text, or the build's where the build is
// of this very text. The paper is `article-basic`, whose real build prints 1, 2, 2.1 and 3.

const FIXTURE = readFileSync(
  join(import.meta.dirname, '..', '..', '..', '..', '..', 'fixtures', 'article-basic', 'main.tex'),
  'utf8',
);
const ROOT = 'main.tex';
const count = (text: string, built = {}) => provisional({ [ROOT]: text }, ROOT, built);
const shown = (text: string, built: Parameters<typeof headingNumbers>[1] = null) =>
  headingNumbers(count(text), built).map((h) => h.number);

/** What `article-basic`'s build gave its labels: the .aux's `\newlabel`s. */
const BUILD = {
  labels: {
    'sec:intro': { number: '1' },
    'sec:method': { number: '2' },
    'sec:results': { number: '3' },
  },
};

describe('the number of each heading before a build', () => {
  it('is the count of the text: 1, 2, 2.1, 3 on article-basic', () => {
    const h = headingNumbers(count(FIXTURE), null);
    expect(h.map((x) => x.number)).toEqual(['1', '2', '2.1', '3']);
    expect(h.map((x) => x.level)).toEqual([1, 1, 2, 1]);
    expect(h.every((x) => x.from === 'count')).toBe(true);
  });

  it('gives a starred heading none, and counts on past it', () => {
    const text = FIXTURE.replace('\\section{Method}', '\\section*{Method}');
    expect(shown(text)).toEqual(['1', null, '1.1', '2']);
  });

  it('renumbers the headings after one that is added, or removed', () => {
    const added = FIXTURE.replace(
      '\\section{Method}',
      '\\section{Background}\n\n\\section{Method}',
    );
    expect(shown(added)).toEqual(['1', '2', '3', '3.1', '4']);
    const removed = FIXTURE.replace('\\section{Introduction}', '');
    expect(shown(removed)).toEqual(['1', '1.1', '2']);
  });

  it('numbers a subsubsection, and starts the subsections again in each section', () => {
    const text = [
      '\\documentclass{article}',
      '\\begin{document}',
      '\\section{A}',
      '\\subsection{B}',
      '\\subsubsection{C}',
      '\\subsubsection{D}',
      '\\section{E}',
      '\\subsection{F}',
      '\\subsubsection{G}',
      '\\end{document}',
    ].join('\n\n');
    expect(shown(text)).toEqual(['1', '1.1', '1.1.1', '1.1.2', '2', '2.1', '2.1.1']);
  });

  it('draws no number for a paragraph heading, or in a class that is not article', () => {
    const text = FIXTURE.replace('\\section{Method}', '\\paragraph{Method}');
    // \paragraph is not counted at depth 3 of article: nothing before it, and nothing moves.
    expect(shown(text)).toEqual(['1', null, '1.1', '2']);
    const ieee = FIXTURE.replace('{article}', '{IEEEtran}');
    expect(shown(ieee)).toEqual([null, null, null, null]);
  });

  it('draws none where the text has no \\documentclass (a file of a paper)', () => {
    expect(shown('\\section{A}\n\n\\section{B}\n')).toEqual([null, null]);
  });
});

describe('the number of each heading after a build', () => {
  it('is the build’s where the heading has a label the build knows', () => {
    const h = headingNumbers(count(FIXTURE, BUILD.labels), BUILD);
    expect(h.map((x) => [x.number, x.from])).toEqual([
      ['1', 'build'],
      ['2', 'build'],
      ['2.1', 'count'],
      ['3', 'build'],
    ]);
  });

  it('wins over the count where they differ', () => {
    const odd = { labels: { 'sec:intro': { number: '7' } } };
    expect(shown(FIXTURE, odd)).toEqual(['7', '2', '2.1', '3']);
  });

  it('falls back to the count for a heading the build has no label for', () => {
    const none = { labels: { 'sec:elsewhere': { number: '4' } } };
    expect(shown(FIXTURE, none)).toEqual(['1', '2', '2.1', '3']);
    expect(shown(FIXTURE, { labels: {} })).toEqual(['1', '2', '2.1', '3']);
  });

  it('never gives a starred heading a number, whatever the build says', () => {
    const text = FIXTURE.replace('\\section{Introduction}', '\\section*{Introduction}');
    const h = headingNumbers(count(text, BUILD.labels), BUILD);
    expect(h[0].number).toBeNull();
  });
});

describe('a period printed after the number', () => {
  // The section and subsection samples from the recorded lind-jepa look.
  const printed = {
    section: { numberSample: ['1.', '2.', '3.'] },
    subsection: { numberSample: ['4.1.', '4.2.', '6.1.'] },
  };

  it('follows the live count including inserted and starred headings', () => {
    const updated = FIXTURE.replace(
      '\\section{Method}',
      '\\section*{Background}\n\n\\section{Inserted}\n\n\\section{Method}',
    );
    const h = headingNumbers(count(updated), null, printed);
    expect(h.map((x) => x.number)).toEqual(['1.', null, '2.', '3.', '3.1.', '4.']);
  });

  it('uses the same printed style with build labels and preserves a period already present', () => {
    const built = { labels: { 'sec:intro': { number: '7' }, 'sec:method': { number: '8.' } } };
    const h = headingNumbers(count(FIXTURE), built, printed);
    expect(h.map((x) => [x.number, x.from])).toEqual([
      ['7.', 'build'],
      ['8.', 'build'],
      ['2.1.', 'count'],
      ['3.', 'count'],
    ]);
  });

  it('requires consistent evidence for each command', () => {
    const h = headingNumbers(count(FIXTURE), null, {
      section: { numberSample: ['1.', '2'] },
      subsection: { numberSample: [] },
    });
    expect(h.map((x) => x.number)).toEqual(['1', '2', '2.1', '3']);
  });
});

describe('which text the build belongs to', () => {
  it('structure is the same until a heading is added, removed, starred or moved a level', () => {
    const base = structureOf(count(FIXTURE));
    expect(structureOf(count(FIXTURE.replace('We call', 'We name')))).toBe(base);
    expect(structureOf(count(FIXTURE.replace('Introduction', 'Opening')))).toBe(base);
    expect(
      structureOf(count(FIXTURE.replace('\\section{Method}', '\\section{M}\n\n\\section{N}'))),
    ).not.toBe(base);
    expect(structureOf(count(FIXTURE.replace('\\section{Method}', '\\section*{Method}')))).not.toBe(
      base,
    );
    expect(
      structureOf(count(FIXTURE.replace('\\subsection{Setup}', '\\subsubsection{Setup}'))),
    ).not.toBe(base);
    expect(structureOf(count(FIXTURE.replace('\\subsection{Setup}', '')))).not.toBe(base);
  });
});

describe('the text a build\u2019s numbers arrived to', () => {
  it('is read when they arrive, and not again by a view made after the text moved on', () => {
    const arrivedTo = arrivals<object, object>();
    const numbers = {};
    const text = {};
    let now = FIXTURE;
    const read = () => structureOf(count(now, BUILD.labels));
    // The view there when the numbers arrive reads the text as it is then.
    const then = arrivedTo(numbers, text, read);
    expect(then).toBe(structureOf(count(FIXTURE)));
    // A section is added; the builds have not been heard since, so the numbers are the same.
    now = FIXTURE.replace('\\section{Results}', '\\section{Inserted}\n\n\\section{Results}');
    expect(structureOf(count(now))).not.toBe(then);
    // The view drawn again asks: the build is still of the text it arrived to, not of this one.
    expect(arrivedTo(numbers, text, read)).toBe(then);
    // Numbers that arrive now (another build's, or the same ones heard again) are read now.
    expect(arrivedTo({}, text, read)).toBe(structureOf(count(now)));
    // And each text has its own answer.
    expect(arrivedTo(numbers, {}, () => null)).toBeNull();
  });

  // F18-NUMBERS: numbers that arrived while no view was there (the person in Source).
  it('read by a view made after they arrived, with the text changed here since, are not its', () => {
    const arrivedTo = arrivals<object, object>();
    const text = {};
    const now = FIXTURE.replace('\\section{Results}', '\\section{Inserted}\n\n\\section{Results}');
    const read = () => structureOf(count(now, BUILD.labels));
    // The text changed here since: the text they arrived to is not known, so they are of none.
    const late = arrivedTo({}, text, read, () => true);
    expect(late).toBeNull();
    // Nothing changed here since: the text is as it was when they arrived.
    expect(arrivedTo({}, text, read, () => false)).toBe(structureOf(count(now)));
    // Numbers read as they arrive are read then, whatever was typed a moment before.
    const numbers = {};
    expect(arrivedTo(numbers, text, read)).toBe(structureOf(count(now)));
    expect(arrivedTo(numbers, text, read, () => true)).toBe(structureOf(count(now)));
  });
});

describe('the document and the text agreeing on their headings', () => {
  const numbers = headingNumbers(count(FIXTURE), null);
  it('agrees when there are as many, each at the level its command makes', () => {
    expect(agrees([1, 1, 2, 1], numbers)).toBe(true);
  });
  it('does not when one has a heading the other has not, or at another level', () => {
    expect(agrees([1, 1, 2, 1, 1], numbers)).toBe(false);
    expect(agrees([1, 1, 1], numbers)).toBe(false);
    expect(agrees([1, 2, 2, 1], numbers)).toBe(false);
    expect(agrees([], numbers)).toBe(false);
  });
});

it('sets the number off from the title by a quad, as article does', () => {
  expect(GAP_EM).toBe(1);
});

describe('the room after a number', () => {
  const look = {
    section: { numberSample: ['1'], numberGap: 3.2 },
    subsection: { numberSample: ['1.1'], numberGap: null },
    subsubsection: { numberSample: ['1.1.1'] },
  };
  it("is the PDF's, in points, for the level's command", () => {
    expect(numberGapOf(look, 1)).toBe(3.2);
  });
  it('is null where the look did not measure it, so a quad stands (GAP_EM)', () => {
    expect(numberGapOf(look, 2)).toBeNull();
    expect(numberGapOf(look, 3)).toBeNull();
    expect(numberGapOf(undefined, 1)).toBeNull();
    expect(numberGapOf({}, 1)).toBeNull();
  });
});
