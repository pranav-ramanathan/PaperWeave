'use client';
// The spike's page: mounts the view once the paper's font is there to be measured.
import { useEffect, useRef, useState } from 'react';
import { pageNonce } from '../../nonce';
import { TWO_COLUMN } from './layout';
import { mount, type Mounted, type Options } from './view';

declare global {
  interface Window {
    /** For tests/e2e/pages-spike.spec.ts. */
    __pages?: Mounted;
  }
}

export default function PagesSpike({ options }: { options: Options }) {
  const root = useRef<HTMLDivElement>(null);
  const [said, say] = useState('Laying out…');
  useEffect(() => {
    let mounted: Mounted | undefined;
    let gone = false;
    void document.fonts.ready.then(async () => {
      // The faces are loaded when something uses them: ask for the two the galley draws with.
      // (Only the paper's own face: its fallbacks are the machine's, and asking for one that
      // is not there fails.)
      const family = getComputedStyle(document.documentElement)
        .getPropertyValue('--pw-font-serif')
        .split(',')[0];
      await Promise.all(
        ['400', '700'].map((w) => document.fonts.load(`${w} 13.3333px ${family}`).catch(() => [])),
      );
      if (gone || !root.current) return;
      const t0 = performance.now();
      mounted = mount(root.current, TWO_COLUMN, options, pageNonce());
      window.__pages = mounted;
      const { slices, blocks } = mounted.layout();
      say(
        `${Math.ceil(slices / TWO_COLUMN.cols)} pages, ${blocks.length} blocks, ` +
          `laid out in ${Math.round(performance.now() - t0)} ms`,
      );
    });
    return () => {
      gone = true;
      mounted?.destroy();
      delete window.__pages;
    };
  }, [options]);
  return (
    <main style={{ background: '#d9d9d6', minHeight: '100vh', padding: '16px 0 48px' }}>
      <h1 style={{ font: '600 16px system-ui', textAlign: 'center', margin: '0 0 4px' }}>
        Pages spike: a galley in slices
      </h1>
      <p role="status" style={{ font: '13px system-ui', textAlign: 'center', margin: '0 0 12px' }}>
        {said}
      </p>
      <div ref={root} className="pg-root" />
    </main>
  );
}
