'use client';

import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { Build } from '@paperweave/server';
import PdfView, { usePdfZoom } from '../app/projects/[id]/files/[fileId]/PdfView';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from './ui/dialog';

/** How the builds stand, as the builds route says it (the same answer the PDF pane reads). */
type Builds = { latest: Build | null; lastGood: Build | null };

/** While the overlay is open it asks how the builds stand this often, so that it follows them. */
const FOLLOW_EVERY_MS = 3000;
/** And the "built … ago" is brought up to date this often. */
const CLOCK_EVERY_MS = 30_000;

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** "just now", "3 minutes ago", "2 hours ago": the time since `iso`, in words. */
function ago(iso: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'just now';
  const words = new Intl.RelativeTimeFormat([], { numeric: 'always' });
  return minutes < 60
    ? words.format(-minutes, 'minute')
    : words.format(-Math.round(minutes / 60), 'hour');
}

/** What the overlay says, from how the builds stand: the "built at" line and the status. */
export function pdfSaid(builds: Builds | null, now: number): { built: string; status: string } {
  if (!builds) return { built: 'Checking for a PDF…', status: '' };
  const { latest, lastGood } = builds;
  if (!lastGood) {
    return {
      built: 'No PDF yet.',
      status:
        latest?.status === 'failed'
          ? 'The first build failed, so there is no PDF yet.'
          : 'No PDF yet. The first build is running.',
    };
  }
  const at = lastGood.finishedAt ?? lastGood.createdAt;
  const built = `Built at ${clock(at)}, ${ago(at, now)}`;
  if (latest?.status === 'failed') {
    return { built, status: `The last build failed. This is the PDF from ${clock(at)}.` };
  }
  const ahead =
    latest?.status === 'queued' || lastGood.stale || (!!latest && latest.id !== lastGood.id);
  return {
    built,
    status: ahead ? 'Your text is ahead of this PDF. Building…' : 'Matches the PDF',
  };
}

/**
 * The PDF button of the Pages toolbar, and its overlay: the latest PDF that built, drawn by the
 * PDF pane's own `PdfView`, over the page (design section 3.5). Esc, Close or a click outside
 * closes it and focus goes back to the button. Nothing here edits the paper.
 */
export function PagesPdfButton() {
  const { id } = useParams<{ id?: string }>();
  const [open, setOpen] = useState(false);
  const [builds, setBuilds] = useState<Builds | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const zoom = usePdfZoom();
  const middle = useRef(() => {});

  // Only while open: ask how the builds stand now and every few seconds, and keep the clock.
  useEffect(() => {
    if (!open || !id) return;
    let stop = false;
    const ask = () =>
      fetch(`/projects/${id}/builds`, { cache: 'no-store' })
        .then((res) => (res.ok ? (res.json() as Promise<Builds>) : null))
        .then((next) => {
          if (!stop && next) setBuilds(next);
        })
        .catch(() => {});
    void ask();
    const poll = setInterval(() => void ask(), FOLLOW_EVERY_MS);
    const tick = setInterval(() => setNow(Date.now()), CLOCK_EVERY_MS);
    setNow(Date.now());
    return () => {
      stop = true;
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [open, id]);

  const said = pdfSaid(builds, now);
  const shown = builds?.lastGood ?? null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button">PDF</button>
      </DialogTrigger>
      <DialogContent className="h-[calc(100dvh-2rem)] grid-rows-[auto_auto_minmax(0,1fr)] overflow-hidden sm:max-w-[56rem]">
        <DialogTitle>Compiled PDF</DialogTitle>
        <div className="flex flex-col gap-1 pr-8">
          <DialogDescription>{said.built}</DialogDescription>
          <p role="status" className="text-sm">
            {said.status}
          </p>
        </div>
        {shown ? (
          // `.build` carries the PDF's styles (pdf.css), as in Source's pane; the overrides keep
          // the pane's own frame (padding, border) off it.
          <div className="build flex min-h-0 flex-col !border-0 !bg-transparent !p-0 [&_.pdf]:!h-auto [&_.pdf]:flex-1">
            <PdfView
              src={`/projects/${id}/builds/${shown.id}/pdf`}
              mark={null}
              onPick={() => {}}
              middle={middle}
              zoom={zoom.zoom}
            />
          </div>
        ) : (
          <div />
        )}
      </DialogContent>
    </Dialog>
  );
}
