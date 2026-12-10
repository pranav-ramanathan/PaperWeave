# Feel round: probes and replay scripts

The builders wrote these during the round and never committed them: the replay scripts lived in
the old session's scratch folder, and the probe in a git-ignored file. They are kept here so the
next steps in [`../FEEL-ROUND.md`](../FEEL-ROUND.md) Part 4 can be done in a new container. They
are reference, not code that runs in CI.

## `replay.mts` and `rest-replay.mts` (feel-check-review)

feel-check-review makes the feel check count more, so `main`'s own numbers rise. FEEL-ROUND.md
Part 4 lets it write those rises into the baseline only when a replay shows each one comes from
the new counting. These two scripts count the same recorded frames with `main`'s scripts and with
the branch's.

To use them:

1. Make a detached worktree of `origin/main` (OLD) next to the branch's worktree (NEW).
2. Run the feel check on the branch with `FEEL_DEBUG=1`. It writes
   `test-results/feel/<paper>-frames.json`, `<paper>.json` and `<paper>-build.json`.
3. Save the scripts below anywhere outside the repo, and run them with Node 22, as the builder
   did:

```
OLD=<main worktree> NEW=<branch worktree> node --experimental-strip-types replay.mts test-results/feel/<paper>-frames.json test-results/feel/<paper>.json
OLD=<main worktree> NEW=<branch worktree> node --experimental-strip-types rest-replay.mts test-results/feel <paper>
```

**What has been run.** `replay.mts` ran on the builder's run "after-2", and ran again from this
copy on 10 Dec. Its `article` totals were, `main` then branch: 9: 6 and 6, 10: 12 and 12, 14: 78
and 94, 15: 2 and 2. `rest-replay.mts` has never run to the end. It needs the `pdf` and `rects`
that the branch's build file has only had since 1c15620, and no run since has one. On an older
build file it stops in `pdfLines`.

`replay.mts` prints criteria 9, 10, 14 and 15 per edit as `main->branch`, and a total. Set
`WHY="edit 2"` to list the lines behind 14 in that edit. `rest-replay.mts` prints 5, 6 and 8 for the
start rest. Set `WHY=1` to list the lines only one side counts.

```ts
// replay.mts <frames.json> <details.json>: the typing and landing numbers (9, 10, 14, 15) of one
// run's recorded frames, counted by main's frames.ts and by this branch's, on the same frames.
// The rest after the landing is not in the frames file: the last landed frame stands for it, in
// both countings alike. Typing is counted without the page at rest (`all`), in both.
import { readFileSync } from 'node:fs';
// OLD: a detached worktree of origin/main; NEW: the branch's worktree.
const OLD = process.env.OLD!;
const NEW = process.env.NEW!;
const o = await import(`${OLD}/scripts/pages/feel/frames.ts`);
const n = await import(`${NEW}/scripts/pages/feel/frames.ts`);
const [fr, det] = process.argv.slice(2);
const all = JSON.parse(readFileSync(fr!, 'utf8')) as Record<string, any[]>;
const g = JSON.parse(readFileSync(det!, 'utf8')).geometry;
const sum: Record<string, [number, number]> = { 9: [0, 0], 10: [0, 0], 14: [0, 0], 15: [0, 0] };
let before: any = null;
for (const [edit, frames] of Object.entries(all)) {
  const aim = frames.filter((f) => f.label === 'aim');
  const typed = frames.filter((f) => f.label === 'typing');
  const held = frames.filter((f) => f.label === 'held');
  const land = frames.filter((f) => f.label === 'land');
  const undo = edit === 'edit 10';
  const restFrame = aim.at(-1) ?? typed[0];
  const row: string[] = [edit];
  if (!undo && restFrame && typed.length) {
    const a = o.typing(restFrame, typed, g);
    const b = n.typing(restFrame, typed, g);
    sum[9]![0] += a.above.n;
    sum[9]![1] += b.above.n;
    sum[10]![0] += a.below.n;
    sum[10]![1] += b.below.n;
    row.push(`9 ${a.above.n}->${b.above.n}`, `10 ${a.below.n}->${b.below.n}`);
  }
  if (land.length) {
    const heldLast = held.at(-1) ?? typed.at(-1) ?? restFrame;
    const start = before ?? restFrame;
    const a = o.landing(heldLast, land, o.editedBlocks(start, heldLast), g);
    const keys = undo ? new Set<number>() : n.typedBlocks([...typed, ...held]);
    const b = n.landing(heldLast, land, keys.size ? keys : n.editedBlocks(start, heldLast), g);
    sum[14]![0] += a.moved.n;
    sum[14]![1] += b.moved.n;
    sum[15]![0] += a.jumped.what.length;
    sum[15]![1] += b.jumped.what.length;
    row.push(
      `14 ${a.moved.n}->${b.moved.n}`,
      `15 ${a.jumped.what.length}->${b.jumped.what.length}`,
    );
    if (process.env.WHY === edit)
      console.log(JSON.stringify({ old: a.moved.what, new: b.moved.what }, null, 1));
  }
  before = land.at(-1) ?? before;
  console.log(row.join('  '));
}
console.log('total', JSON.stringify(sum));
```

```ts
// rest-replay.mts <details-dir> <paper>: the start rest (5, 6, 8) of one run, counted by main's
// rest.ts and by this branch's, on the same snapshot and the same first build's PDF lines.
import { readFileSync } from 'node:fs';
// OLD: a detached worktree of origin/main; NEW: the branch's worktree.
const OLD = process.env.OLD!;
const NEW = process.env.NEW!;
const o = await import(`${OLD}/scripts/pages/feel/rest.ts`);
const n = await import(`${NEW}/scripts/pages/feel/rest.ts`);
const [dir, paper] = process.argv.slice(2);
const det = JSON.parse(readFileSync(`${dir}/${paper}.json`, 'utf8'));
const b = JSON.parse(readFileSync(`${dir}/${paper}-build.json`, 'utf8'));
const g = det.geometry;
const a = o.rest(det.start, o.pdfLines(b.pdf, g), g, g.block, b.rects);
const c = n.rest(det.start, n.pdfLines(b.pdf, g), g, g.block, b.rects);
const show = (k: string) => {
  console.log(
    `${paper} ${k}: main ${a[k].n} of ${a[k].of ?? '?'}, branch ${c[k].n} of ${c[k].of ?? '?'}`,
  );
  const only = (x: string[], y: string[]) => x.filter((w) => !y.includes(w));
  if (process.env.WHY) {
    for (const w of only(c[k].what, a[k].what).slice(0, 12)) console.log('   + ' + w);
    for (const w of only(a[k].what, c[k].what).slice(0, 12)) console.log('   - ' + w);
  }
};
for (const k of ['placed', 'starts', 'missing']) show(k);
```

## `zz-qp-probe.spec.ts` (quiet-page, kit criterion 8: 445 against 444)

This probe found that the first line under "2.10 Citations and References" on the kit's page 5 has
one zero-size client rect at scroll 0, and a normal one after `scrollIntoView`. FEEL-ROUND.md Part
4, quiet-page, says where to run it. Save it as `tests/e2e/zz-qp-probe.spec.ts`, which git ignores,
and run it like any feel spec with `FEEL_ICML_KIT` set. It writes `test-results/qp-probe.json`.

```ts
// A probe, not committed: why the kit's page-5 line "Please use APA…" is not read at the start.
import { expect, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import { installRecorder, type RecorderApi } from '../../scripts/pages/feel/record.ts';
import { atRest, choosePages, person, signIn } from './helpers';
import { importZip } from './start';

test.use({ deviceScaleFactor: 2, viewport: { width: 1400, height: 1500 } });
const KIT = process.env.FEEL_ICML_KIT!;
const GALLEY = '[data-testid="pages-view"] .pg-galley:not(.pg-probe)';

test('probe', async ({ browser }) => {
  test.setTimeout(15 * 60_000);
  const { page, email } = await person(browser, 'qp-probe');
  await page.goto('/sign-in');
  await signIn(page, email);
  const names = [
    'algorithm.sty',
    'algorithmic.sty',
    'example_paper.bib',
    'example_paper.tex',
    'fancyhdr.sty',
    'icml2027.bst',
    'icml2027.sty',
    'icml_numpapers.pdf',
  ];
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), 'Probe kit.zip');
  writeFileSync(
    zip,
    await writeZip(names.map((f) => ({ path: f, bytes: readFileSync(join(KIT, f)) }))),
  );
  await importZip(page, zip);
  await page.getByRole('link', { name: 'example_paper.tex' }).first().click();
  await choosePages(page);
  await expect(page.locator(GALLEY)).not.toBeEmpty({ timeout: 120_000 });
  await expect
    .poll(() => page.locator('[data-testid="pages-view"] .pg-root').getAttribute('data-settled'), {
      timeout: 10 * 60_000,
    })
    .toBeTruthy();
  await atRest(page);
  await page.evaluate(installRecorder);
  const ok = await page.evaluate(() =>
    (window as unknown as { __feel: RecorderApi }).__feel.still(30, 3600),
  );
  expect(ok).toBe(true);
  const dump = async (label: string) =>
    page.evaluate(
      ({ GALLEY, label }) => {
        const galley = document.querySelector(GALLEY)!;
        const kids = [...galley.children] as HTMLElement[];
        const i = kids.findIndex((k) => (k.textContent ?? '').includes('Please use APA'));
        const out: Record<string, unknown> = { label, index: i, n: kids.length };
        const blk = kids[i];
        if (!blk) return out;
        const r = (x: DOMRect) => [x.left, x.top, x.right, x.bottom].map((v) => +v.toFixed(1));
        out.block = { cls: blk.className, rect: r(blk.getBoundingClientRect()) };
        out.prev = [kids[i - 1], kids[i - 2]].map((k) => ({
          cls: k?.className,
          rect: k ? r(k.getBoundingClientRect()) : null,
          html: k?.outerHTML.slice(0, 600),
        }));
        out.pieces = [...blk.querySelectorAll<HTMLElement>('[data-line]')].map((p) => {
          const cs = getComputedStyle(p);
          return {
            text: (p.textContent ?? '').slice(0, 50),
            vis: cs.visibility,
            op: cs.opacity,
            disp: cs.display,
            rects: [...p.getClientRects()].map(r),
            check: p.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
          };
        });
        out.html = blk.outerHTML.slice(0, 3000);
        const sheets = [...document.querySelectorAll<HTMLElement>('.pg-sheet')].map((s) =>
          r(s.getBoundingClientRect()),
        );
        out.sheets = sheets;
        const snap = (window as unknown as { __feel: RecorderApi }).__feel.snapshot(label);
        out.rows = snap.rows
          .filter((x) => x.block === i || x.block === i - 1)
          .map((x) => `${x.block} p${x.sheet} ${x.top} ${x.text.slice(0, 40)}`);
        out.scroll = [scrollY, document.scrollingElement?.scrollTop];
        const view = document.querySelector('[data-testid="pages-view"]')!;
        const root = view.querySelector('.pg-root') as HTMLElement | null;
        out.win = [innerWidth, innerHeight, devicePixelRatio];
        out.view = {
          pending: view.getAttribute('data-pending'),
          look: view.getAttribute('data-look'),
          rootTop: root?.getBoundingClientRect().top,
          hidden: root?.getAttribute('data-hidden'),
          cover: root?.getAttribute('data-cover'),
        };
        out.bar = (() => {
          const b = document.querySelector('.pages-bar');
          return b
            ? { parent: b.parentElement?.className, rect: r(b.getBoundingClientRect()) }
            : null;
        })();
        out.near = kids.slice(i - 3, i + 3).map((k) => ({
          cls: k.className,
          style: k.getAttribute('style'),
          rect: r(k.getBoundingClientRect()),
          lines: k.querySelectorAll('[data-line]').length,
          text: (k.textContent ?? '').slice(0, 60),
        }));
        return out;
      },
      { GALLEY, label },
    );
  const first = await dump('start');
  console.log('probe start', JSON.stringify(first, null, 1));
  // And once the block is in the window.
  await page.evaluate((GALLEY) => {
    const galley = document.querySelector(GALLEY)!;
    const k = [...galley.children].find((c) => (c.textContent ?? '').includes('Please use APA'));
    k?.scrollIntoView({ block: 'center' });
  }, GALLEY);
  await page.waitForTimeout(1500);
  const second = await dump('in sight');
  console.log('probe in sight', JSON.stringify(second, null, 1));
  writeFileSync('test-results/qp-probe.json', JSON.stringify({ first, second }, null, 1));
});
```
