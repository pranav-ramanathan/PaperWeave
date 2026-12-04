// Pages feature: the reading layout (P44a; slices.ts `watchReading`). Under 40rem, at 400% zoom
// or by the person's choice, the pages are off and the text is one column that wraps to the
// window. The galley is then shown as it is laid out, so the browser's own answers about places
// are right, and the layout's are off (`asLaidOut`).
import type { PagesFeature } from '../feature';
import { watchReading } from '../slices';

export const reading: PagesFeature = {
  name: 'reading',
  mount({ root, opts }) {
    const r = watchReading(root, opts.marked ?? root, opts.nonce);
    return { asLaidOut: r.reading, destroy: r.destroy };
  },
};
