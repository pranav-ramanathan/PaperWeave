// The detectors the sweep (sweep.spec.ts) uses for how a page reads when it is spaced, enlarged or
// narrow, checked on a page made to fail them: a pass there means something. The pages and windows
// themselves are swept in sweep.spec.ts.
//  - WCAG 1.4.12, text spacing: line height 1.5, a space of 2em after a paragraph, letters
//    0.12em and words 0.16em apart, on every element (the usual text-spacing bookmarklet).
//  - WCAG 1.4.4, resize text: all the text 200% of its size, the page not zoomed.
//  - WCAG 1.4.10, reflow, at 320 CSS pixels.
import { expect, test } from '@playwright/test';
import { enlarged, lostOnTour as lost, spaced } from './look';

test('the checks see what they are for', async ({ page }) => {
  // A page built to lose things, so that a pass above means something.
  await page.setContent(`
    <p id="t" style="font-size: 15px">Some text</p>
    <div style="width: 60px; height: 20px; overflow: hidden">A line of text that does not fit in its box</div>
    <div style="width: 200px; height: 20px; overflow: clip">One<br>two<br>three</div>
    <div style="position: relative; height: 40px">
      <button style="position: absolute; left: 0; top: 0">First button</button>
      <button style="position: absolute; left: 20px; top: 5px">Second button</button>
    </div>
    <p style="width: 160px"><a href="#">Download ZIP</a> <a href="#" id="wraps">ZIP with review data</a></p>
    <div style="width: 3000px; height: 1px"></div>`);
  // The second link wraps, so its bounding box covers the first; on the screen they do not meet.
  expect(await page.locator('#wraps').evaluate((e) => e.getClientRects().length)).toBe(2);
  const found = await lost(page);
  expect(found.some((s) => s.startsWith('the page scrolls sideways'))).toBe(true);
  expect(found.filter((s) => s.includes('cuts off its text'))).toHaveLength(2);
  expect(found.filter((s) => s.includes('overlap'))).toHaveLength(1);
  await enlarged(page);
  expect(await page.locator('#t').evaluate((e) => getComputedStyle(e).fontSize)).toBe('30px');
  await enlarged(page); // again: still twice the original, not four times
  expect(await page.locator('#t').evaluate((e) => getComputedStyle(e).fontSize)).toBe('30px');
  await page.setContent(`<p id="t" style="font-size: 15px">Some text</p>`);
  await spaced(page);
  expect(await page.locator('#t').evaluate((e) => getComputedStyle(e).letterSpacing)).toBe('1.8px');
});
