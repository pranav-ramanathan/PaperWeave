// Pages, the status (G1-F7): when "Matches the PDF" may be said, from what the page shows. Each
// condition of honest.ts has a case that fails without it; the PDF against the text is the one
// answer Source's status gives too (lib/pdfstate.ts), and the two are checked to agree.
import type { Build } from '@paperweave/server';
import { beforeEach, describe, expect, test } from 'vitest';
import { buildStatus, STUCK_AFTER_MS } from '../buildstatus';
import {
  builds,
  edited,
  heardBuilds,
  pdfNow,
  pdfState,
  type PdfState,
  resetPdf,
  textChanged,
} from '../pdfstate';
import { setTyping } from '../typing';
import type { FeatureEnv } from './feature';
import { facts } from './features/settle';
import {
  AHEAD,
  approximately,
  BUILDING,
  BUILT,
  FAILED,
  failedWords,
  MATCHES,
  NOT_BUILT,
  overlaps,
  type PageFacts,
  pagesInPdf,
  pageStatus,
  partWords,
  placeWords,
  type Proven,
  provenWords,
  READING,
  type Row,
} from './honest';

const build = (id: string, more: Partial<Build> = {}): Build => ({
  id,
  status: 'succeeded',
  createdAt: '2026-12-04T10:00:00Z',
  finishedAt: '2026-12-04T10:00:01Z',
  diagnostics: [],
  timedOut: false,
  cached: false,
  hasPdf: true,
  stale: false,
  revisionId: `r-${id}`,
  ...more,
});
const heard = (latest: Build | null) => ({
  url: '/projects/p/builds',
  latest,
  lastGood: latest?.status === 'succeeded' ? latest : null,
});

/** A page that matches: every fact as it must be. Each case below breaks one. */
const MATCHING: PageFacts = {
  pdf: 'current',
  latest: 'b1',
  settled: 'b1',
  caughtUp: true,
  reading: false,
  unlike: [],
};
const said = (f: Partial<PageFacts>) => pageStatus({ ...MATCHING, ...f });

describe('the status', () => {
  test('"Matches the PDF" only when every condition holds', () => {
    expect(said({})).toEqual({ state: 'matches', words: MATCHES });
  });

  test('where the build is comes first: nothing heard, none, building, failed, ahead', () => {
    expect(said({ pdf: 'unknown' })).toEqual({ state: 'quiet', words: '' });
    expect(said({ pdf: 'none' }).words).toBe(NOT_BUILT);
    expect(said({ pdf: 'building' }).words).toBe(BUILDING);
    expect(said({ pdf: 'failed' }).words).toBe(FAILED);
    expect(said({ pdf: 'ahead' }).words).toBe(AHEAD);
    // Ahead says ahead whatever the page shows.
    expect(said({ pdf: 'ahead', unlike: [{ pos: 1, page: 1, what: 'x' }] }).words).toBe(AHEAD);
  });

  test('a failed build names its first error, and where, in its own words (G1-F31)', () => {
    expect(
      said({
        pdf: 'failed',
        error: { message: 'Too many }’s.', file: 'main.tex', line: 71 },
      }),
    ).toEqual({
      state: 'failed',
      words: 'The last build failed: Too many }’s (main.tex, line 71).',
    });
    expect(
      said({ pdf: 'failed', error: { message: 'The build service could not run.' } }).words,
    ).toBe('The last build failed: The build service could not run.');
    expect(failedWords({ message: 'File `x.sty’ not found', file: 'main.tex' })).toBe(
      'The last build failed: File `x.sty’ not found (main.tex).',
    );
    // A build that said no error is said to have failed, as before.
    expect(failedWords(null)).toBe(FAILED);
    expect(failedWords({ message: '' })).toBe(FAILED);
  });

  // The build is done, so neither says "Building…" (EXACT-WAIT: it did, for minutes after the
  // build had finished, while the worker read the PDF of a paper of many drawn figures).
  test('the latest build read the text, but the page is not settled on it yet: not "Matches"', () => {
    expect(said({ settled: null })).toEqual({ state: 'built', words: BUILT });
    expect(said({ settled: 'b0' })).toEqual({ state: 'built', words: BUILT });
    expect(said({ latest: null })).toEqual({ state: 'built', words: BUILT });
  });

  test('settled, but the look, pictures, printed text or layout have not caught up: not "Matches"', () => {
    expect(said({ caughtUp: false })).toEqual({ state: 'built', words: BUILT });
    expect(BUILT).toBe('Built. Matching the page to the PDF…');
  });

  test('"yet" only while work is still coming: approximate once it has all come, without "yet"', () => {
    const one = [{ pos: 10, page: 2, what: 'a theorem is not drawn in Pages yet' }];
    // The build, the look, the pictures or the line map still to come: the status says so, and
    // does not count parts that may still change.
    expect(said({ pdf: 'building', unlike: one }).words).toBe(BUILDING);
    for (const pending of [{ settled: 'b0' }, { caughtUp: false }])
      expect(said({ ...pending, unlike: one }).words).toBe(BUILT);
    // Everything has come: the parts are what they will be, and it does not promise more.
    const done = said({ unlike: one });
    expect(done).toEqual({
      state: 'approximate',
      words: 'Approximate: 1 part of this page isn’t drawn as in the PDF.',
    });
    expect(done.words).not.toMatch(/\byet\b/);
  });

  test('the reading layout is not the PDF’s pages', () => {
    expect(said({ reading: true })).toEqual({ state: 'reading', words: READING });
  });

  test('any part not drawn as in the PDF makes it approximate, and says how many', () => {
    const one = [{ pos: 10, page: 2, what: 'a theorem is not drawn in Pages yet' }];
    expect(said({ unlike: one })).toEqual({ state: 'approximate', words: approximately(1) });
    expect(approximately(1)).toBe('Approximate: 1 part of this page isn’t drawn as in the PDF.');
    expect(said({ unlike: [...one, ...one, ...one] }).words).toBe(
      'Approximate: 3 parts of this page aren’t drawn as in the PDF.',
    );
    expect(partWords(one[0])).toBe('Page 2: a theorem is not drawn in Pages yet.');
    expect(partWords({ pos: null, page: null, what: 'the paper’s look: stand-in fonts' })).toBe(
      'The paper’s look: stand-in fonts.',
    );
    // A note that ends in a full stop is not given a second.
    expect(partWords({ pos: null, page: null, what: 'the look: a class new to PaperWeave.' })).toBe(
      'The look: a class new to PaperWeave.',
    );
  });
});

describe('overlap, from the layout’s rows', () => {
  const row = (block: number, top: number, height = 20, slice = 0): Row => ({
    block,
    slice,
    top,
    height,
  });

  test('blocks one under the other do not overlap, touching or with room between', () => {
    expect(overlaps([row(0, 0), row(0, 20), row(1, 40), row(2, 70, 80), row(3, 150)])).toEqual([]);
  });

  test('a block drawn over the one before is found, once, as a pair', () => {
    // An equation (block 1, 80 px) set from the bottom of a paragraph, and the next paragraph
    // pinned where the PDF has it, 40 px into the equation.
    const rows = [row(0, 0), row(0, 20), row(1, 40, 80), row(2, 80), row(2, 100)];
    expect(overlaps(rows)).toEqual([[1, 2]]);
  });

  test('a heading drawn over its paragraph’s first line', () => {
    expect(overlaps([row(0, 100, 24), row(1, 105, 20)])).toEqual([[0, 1]]);
  });

  test('closer than a quarter of the smaller row is the room between lines, not an overlap', () => {
    expect(overlaps([row(0, 0, 20), row(1, 15.5, 20)])).toEqual([]);
    expect(overlaps([row(0, 0, 20), row(1, 14.9, 20)])).toEqual([[0, 1]]);
  });

  test('rows of one block, and rows in other slices, are not overlaps', () => {
    expect(overlaps([row(0, 0), row(0, 5)])).toEqual([]);
    expect(overlaps([row(0, 0, 20, 0), row(1, 0, 20, 1)])).toEqual([]);
  });

  test('a block that takes no room is not drawn over anything', () => {
    expect(overlaps([row(0, 0), row(1, 5, 0), row(2, 20)])).toEqual([]);
  });

  test('an overlap behind a taller box is still found', () => {
    expect(overlaps([row(0, 0, 100), row(1, 100), row(2, 50)])).toEqual([[1, 2]]);
  });
});

describe('the PDF against the text: one answer for Pages and Source', () => {
  beforeEach(() => {
    heardBuilds(null);
    resetPdf();
  });

  test('the states, from how the builds stand', () => {
    expect(pdfState(null, false)).toBe('unknown');
    expect(pdfState({ latest: null }, false)).toBe('none');
    expect(pdfState({ latest: build('b1', { status: 'queued' }) }, false)).toBe('building');
    expect(pdfState({ latest: build('b1', { status: 'failed' }) }, false)).toBe('failed');
    expect(pdfState({ latest: build('b1', { stale: true }) }, false)).toBe('ahead');
    expect(pdfState({ latest: build('b1') }, true)).toBe('ahead');
    expect(pdfState({ latest: build('b1') }, false)).toBe('current');
  });

  test('a reload with no edit is not ahead: the file’s text arriving is not a change', () => {
    // FileEditor tells of changes only once the file has arrived; nothing is told here.
    heardBuilds(heard(build('b1')));
    expect(pdfNow()).toBe('current');
  });

  test('an edit the page refused changes no text, and is not ahead', () => {
    heardBuilds(heard(build('b1')));
    // Refused: the shared text is not touched, so nothing is told.
    expect(edited()).toBe(false);
    expect(pdfNow()).toBe('current');
  });

  test('a real change is ahead until a poll asked after it says the build read it', () => {
    heardBuilds(heard(build('b1')));
    textChanged();
    expect(pdfNow()).toBe('ahead');
    // This poll may have been asked before the change reached the server.
    heardBuilds(heard(build('b1')));
    expect(pdfNow()).toBe('ahead');
    // This one was asked after: the server's `stale` says, and it says the build is behind.
    heardBuilds(heard(build('b1', { stale: true })));
    expect(pdfNow()).toBe('ahead');
    // A build that read it.
    heardBuilds(heard(build('b2')));
    expect(pdfNow()).toBe('current');
  });

  test('this person’s edits are ahead while the server does not hold them, and two polls after', () => {
    heardBuilds(heard(build('b1')));
    setTyping(true);
    heardBuilds(heard(build('b1')));
    heardBuilds(heard(build('b1')));
    heardBuilds(heard(build('b1')));
    expect(pdfNow()).toBe('ahead');
    setTyping(false);
    heardBuilds(heard(build('b1', { stale: true })));
    expect(pdfNow()).toBe('ahead');
    heardBuilds(heard(build('b2')));
    expect(pdfNow()).toBe('current');
  });

  test('Source’s status and Pages’ never disagree about the PDF', () => {
    const cases: [Build | null, boolean][] = [];
    for (const latest of [
      null,
      build('b1'),
      build('b1', { stale: true }),
      build('b1', { status: 'queued' }),
      build('b1', { status: 'failed' }),
    ])
      for (const ed of [false, true]) cases.push([latest, ed]);
    for (const [latest, ed] of cases) {
      const b = { latest, lastGood: null, edits: '1', review: '1' };
      const source = buildStatus(b, Date.parse('2026-12-04T10:00:30Z'), '', true, ed);
      const pdf: PdfState = pdfState(b, ed);
      const page = pageStatus({ ...MATCHING, pdf });
      // Source says up to date exactly when Pages may say the page matches (or how it does not).
      expect(source.state === 'The PDF is up to date.', `${latest?.status} ${ed}`).toBe(
        pdf === 'current',
      );
      expect(source.state === 'The PDF is behind the text.').toBe(page.words === AHEAD);
      expect(source.pdf).toBe(pdf);
    }
  });

  // WORKER-MISSING: with no build worker running, the build stays queued for good. Source said so
  // after two minutes; Pages said "Building…" for ever, and its build pane is hidden.
  test('a build that has waited past the build pane’s limit is said so in Pages, in the same words', () => {
    const queued = (ago: number) =>
      build('b1', { status: 'queued', createdAt: new Date(Date.now() - ago).toISOString() });
    const STUCK =
      'Still waiting to compile after two minutes. The build worker may be busy or not running.';
    const env = { root: { hasAttribute: () => false } } as unknown as FeatureEnv;
    const pages = () => pageStatus(facts(env, null));
    const source = () =>
      buildStatus({ ...builds()!, edits: '1', review: '1' }, Date.now(), '', true);

    heardBuilds(heard(queued(60_000)));
    expect(pages()).toEqual({ state: 'building', words: BUILDING });
    expect(source().state).toBe('Compiling…');

    heardBuilds(heard(queued(STUCK_AFTER_MS + 5_000)));
    expect(pages()).toEqual({ state: 'stuck', words: STUCK });
    expect(source().state).toBe(STUCK);

    // Once it is built, or fails, the status says that, as before.
    heardBuilds(heard(build('b1', { createdAt: new Date(Date.now() - 600_000).toISOString() })));
    expect(pages().state).not.toBe('stuck');
    heardBuilds(
      heard(
        build('b1', { status: 'failed', createdAt: new Date(Date.now() - 600_000).toISOString() }),
      ),
    );
    expect(pages()).toEqual({ state: 'failed', words: FAILED });
  });

  // EXACT-WAIT: the build row finished in ten seconds; the worker's look and line map of it came
  // minutes later, and all that time Pages said "Building…". From the builds as the page hears
  // them: "Building…" only while the build is queued or running.
  test('"Building…" while the build runs; once it has finished, that it has built', () => {
    const env = { root: { hasAttribute: () => false } } as unknown as FeatureEnv;
    const now = new Date().toISOString();
    heardBuilds(heard(build('b1', { status: 'queued', createdAt: now })));
    expect(pageStatus(facts(env, null))).toEqual({ state: 'building', words: BUILDING });
    // Finished: the page is not settled on it (its line map is still to come)…
    heardBuilds(heard(build('b1', { createdAt: now })));
    expect(pageStatus(facts(env, null))).toEqual({ state: 'built', words: BUILT });
    expect(facts(env, null).waiting).toBe('lines');
    // …or is, and the look of the build is still to come.
    expect(pageStatus(facts(env, 'b1'))).toEqual({ state: 'built', words: BUILT });
    expect(facts(env, 'b1').waiting).toBe('look');
  });
});

// G1-F22: the list says what differs, of headings and displays too. Before, "Show which" said of a
// paragraph on the wrong page only that it "is not where the PDF has it", and of a heading alone
// at the foot of a page nothing at all.
describe('where the PDF has a block', () => {
  const on = (first: number | null, last = first) => ({
    first,
    last,
    heading: false,
    aside: false,
  });
  const heading = { first: null, last: null, heading: true, aside: false };
  const display = { first: null, last: null, heading: false, aside: false };

  test('a heading is on the page of the block the build set after it', () => {
    // "3 Design": the paragraph before ends on page 1, the one after starts on page 2.
    expect(pagesInPdf([on(1), heading, on(2)])).toEqual([1, 2, 2]);
    // Past a label, which prints nothing and says nothing.
    const label = { first: null, last: null, heading: false, aside: true };
    expect(pagesInPdf([on(1), heading, label, on(2)])).toEqual([1, 2, null, 2]);
  });

  test('a display is on the page of the blocks around it, where they agree', () => {
    expect(pagesInPdf([on(1), display, on(1)])).toEqual([1, 1, 1]);
    // Between a paragraph that ends page 1 and one that starts page 2, it cannot be told.
    expect(pagesInPdf([on(1), display, on(2)])).toEqual([1, null, 2]);
    // A paragraph the build split is on the page it starts on, and ends the page it ends on.
    expect(pagesInPdf([on(1, 2), display, on(2)])).toEqual([1, 2, 2]);
  });

  test('a float says its own page and none of its neighbours’', () => {
    const float = { first: 2, last: 2, heading: false, aside: true };
    expect(pagesInPdf([on(1), float, display, on(1)])).toEqual([1, 2, 1, 1]);
  });

  test('the words say the pages, or how far off the place is, or nothing', () => {
    expect(placeWords(2, 1, null)).toBe('is on page 2 in the PDF, page 1 here');
    expect(placeWords(1, 2, 14.2)).toBe('is on page 1 in the PDF, page 2 here');
    expect(placeWords(2, 2, 7.6)).toBe('is drawn 8 pt lower on the page than in the PDF');
    expect(placeWords(2, 2, -0.2)).toBe('is drawn 1 pt higher on the page than in the PDF');
    expect(placeWords(2, 2, null)).toBeNull();
    expect(placeWords(null, 2, null)).toBeNull();
    expect(
      partWords({ pos: 7, page: 1, what: `the heading “3 Design” ${placeWords(2, 1, null)}` }),
    ).toBe('Page 1: the heading “3 Design” is on page 2 in the PDF, page 1 here.');
  });
});

describe('every paragraph the build proves, as the page sets it (G1-INV)', () => {
  /** Set as the build made it: each case below breaks one thing. */
  const AS_BUILT: Proven = {
    lines: 4,
    set: { rows: 4, pinned: true },
    over: false,
    open: false,
    elsewhere: 0,
    off: 0,
  };
  const said = (p: Partial<Proven>) => provenWords({ ...AS_BUILT, ...p });

  test('line for line where the PDF has it: nothing differs', () => {
    expect(said({})).toBeNull();
    // Within the tolerance the fidelity measure gives a pinned line (0.5 pt).
    expect(said({ off: 0.5 })).toBeNull();
    expect(said({ off: -0.5 })).toBeNull();
    // An open formula whose field fits its line changes no line.
    expect(said({ open: true })).toBeNull();
  });

  test('not on the page as text', () => {
    expect(said({ set: null })).toBe('is in the PDF on 4 lines and is not set as text here');
    expect(said({ set: null, lines: 1 })).toBe(
      'is in the PDF on 1 line and is not set as text here',
    );
  });

  test('not on TeX’s line ends', () => {
    expect(said({ set: { rows: 4, pinned: false } })).toMatch(/^may break its lines differently/);
  });

  test('on another number of rows than TeX made lines', () => {
    expect(said({ set: { rows: 5, pinned: true } })).toBe('is set on 5 lines, the PDF has 4');
    expect(said({ set: { rows: 3, pinned: true } })).toBe('is set on 3 lines, the PDF has 4');
  });

  test('a line too wide as drawn wraps onto a row more: said of the open formula where that is why', () => {
    expect(said({ over: true })).toBe(
      'has a line too wide for the column as drawn: it runs onto a line the PDF does not have',
    );
    expect(said({ over: true, open: true })).toMatch(
      /^has a formula open for editing: its line is too wide for the column while the box is open/,
    );
  });

  test('a row on another page, or off the PDF’s baseline by more than half a point', () => {
    expect(said({ elsewhere: 2 })).toBe('has 2 lines on another page than in the PDF');
    expect(said({ off: 0.6 })).toBe('has a line drawn 0.6 pt lower on the page than in the PDF');
    expect(said({ off: -13.55 })).toBe(
      'has a line drawn 13.6 pt higher on the page than in the PDF',
    );
  });

  test('one reason, the first: what is not there is not said to be off its baseline', () => {
    expect(said({ set: null, over: true, off: 3 })).toMatch(/is not set as text here$/);
    expect(said({ over: true, off: 3 })).toMatch(/^has a line too wide/);
    expect(said({ elsewhere: 1, off: 3 })).toMatch(/another page/);
  });
});
