import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import PagesSpike from '../../../lib/pages/spike/PagesSpike';

// The Pages design's first spike (docs/pages-spike-view.md): generated text in prosemirror-view,
// broken into lines by decorations and shown as two-column pages by moving slices of it. A
// workbench like /spike: there only where SPIKE is on, and nothing in the product leads to it.
export const metadata: Metadata = { title: 'Pages spike' };
export const dynamic = 'force-dynamic';

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    vertical?: string;
    slices?: string;
    compose?: string;
    mouse?: string;
    far?: string;
    ends?: string;
    draw?: string;
    pages?: string;
  }>;
}) {
  if (process.env.SPIKE !== '1') notFound();
  const asked = await searchParams;
  return (
    <PagesSpike
      options={{
        nativeVertical: asked.vertical === 'native',
        unsliced: asked.slices === 'off',
        holdWhileComposing: asked.compose !== 'free',
        nativeMouse: asked.mouse === 'native',
        deferFar: asked.far !== 'now',
        softEnds: asked.ends !== 'hard',
        skipFar: asked.draw !== 'all',
        pages: Math.min(60, Math.max(1, Number(asked.pages) || 30)),
      }}
    />
  );
}
