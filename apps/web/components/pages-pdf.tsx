'use client';

import { useParams } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Build } from '@paperweave/server';
import { MATCHES, onPageSays, pageSaid } from '../lib/pages/honest';
import type { SourcePlace } from '../lib/pdfsync';
import PdfView, { type Mark, usePdfZoom } from '../app/projects/[id]/files/[fileId]/PdfView';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from './ui/dialog';

/** How the builds stand, as the builds route says it (the same answer the PDF pane reads). */
type Builds = { latest: Build | null; lastGood: Build | null };

/** While the overlay is open it asks how the builds stand this often, so that it follows them. */
const FOLLOW_EVERY_MS = 3000;
/** And the "built … ago" is brought up to date this often. */
const CLOCK_EVERY_MS = 30_000;

/** What the header says where the page's own status says it matches the PDF (G1-F14). */
export const PAGE_MATCHES = 'The page matches this PDF';
/** The same, in the reading layout: the pages it answers for are not drawn there (G1-F31). */
export const PAGES_MATCH = 'In page layout, the page matches this PDF.';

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

/**
 * What the overlay says, from how the builds stand: the "built at" line and the status. Where the
 * PDF is the text as it is, the status is the page's own against it, as the status chip says it
 * (`page`, honest.ts): before, it said "Matches the PDF" from the builds alone, over a page that
 * did not (G1-F7). Where the page does match, it says so as a sentence about the page (the chip's
 * "Matches the PDF" is a label). Without a page's word, it says only that the PDF is up to date.
 */
export function pdfSaid(
  builds: Builds | null,
  now: number,
  page: string | null = null,
  reading = false,
): { built: string; status: string } {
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
    status: ahead
      ? 'Your text is ahead of this PDF. Building…'
      : page === MATCHES
        ? reading
          ? PAGES_MATCH
          : PAGE_MATCHES
        : page || 'The PDF is up to date.',
  };
}

/**
 * The PDF button of the Pages toolbar, and its overlay: the latest PDF that built, drawn by the
 * PDF pane's own `PdfView`, over the page (design section 3.5). Esc, Close or a click outside
 * closes it and focus goes back to the button, or, given `onClosed`, wherever that puts it: the
 * editor puts it back in the text, at the caret (G1-F17), where there is text to go to. Nothing
 * here edits the paper.
 *
 * The pages scroll (wheel and keys) within the dialog, and it opens at `place`, the caret's line
 * as the editor says it, found in the PDF by the same SyncTeX answer as Source's "Show in PDF"
 * (G1-F14). Where no place is known, or the PDF does not say, it opens at the top.
 */
export function PagesPdfButton({
  place,
  onClosed,
}: {
  place?: () => Omit<SourcePlace, 'path'> | null;
  /** Where the keyboard goes once it is closed: true if it went somewhere, else the button. */
  onClosed?: () => boolean;
}) {
  const { id } = useParams<{ id?: string }>();
  const [open, setOpen] = useState(false);
  const [builds, setBuilds] = useState<Builds | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const zoom = usePdfZoom();
  const middle = useRef(() => {});
  const content = useRef<HTMLDivElement>(null);
  // Where the caret was as the overlay opened, and where the PDF puts it (for the first PDF shown:
  // a build that comes in while it is open does not take the reader back there).
  const asked = useRef<Omit<SourcePlace, 'path'> | null>(null);
  const [mark, setMark] = useState<(Mark & { pdf: string }) | null>(null);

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

  // What the page says of itself against the PDF: the overlay says the same (honest.ts). In the
  // reading layout, what it says of the pages, which the overlay is there to compare (G1-F31).
  const page = useSyncExternalStore(
    onPageSays,
    () => pageSaid()?.pages ?? pageSaid()?.words ?? null,
    () => null,
  );
  const reading = useSyncExternalStore(
    onPageSays,
    () => pageSaid()?.state === 'reading',
    () => false,
  );
  const said = pdfSaid(builds, now, page, reading);
  const shown = builds?.lastGood ?? null;
  const shownId = shown?.id ?? null;

  // The caret's place in the first PDF shown: the same answer as Source's "Show in PDF".
  useEffect(() => {
    const where = asked.current;
    if (!open || !id || !shownId || !where) return;
    let stop = false;
    const along = where.share === undefined ? '' : `&share=${where.share.toFixed(4)}`;
    fetch(`/projects/${id}/builds/${shownId}/sync?file=${where.fileId}&line=${where.line}${along}`)
      .then((res) => (res.ok ? (res.json() as Promise<Mark & { error?: string }>) : null))
      .then((found) => {
        if (stop) return;
        // Asked once: a build that comes in later does not take the reader back to the caret.
        asked.current = null;
        if (found && !found.error) setMark({ ...found, pdf: shownId });
      })
      .catch(() => {});
    return () => void (stop = true);
  }, [open, id, shownId]);

  const choose = (next: boolean) => {
    asked.current = next ? (place?.() ?? null) : null;
    setMark(null);
    setOpen(next);
  };
  return (
    <Dialog open={open} onOpenChange={choose}>
      <DialogTrigger asChild>
        <button type="button">PDF</button>
      </DialogTrigger>
      <DialogContent
        // The pages get the rest of the dialog, but never less than 20rem or 70% of the window:
        // where the header takes more than that leaves (a window 200 px high, 400% zoom), the
        // dialog scrolls, and the pages are still there to read (G1-F31: they were 2 px high).
        className="h-[calc(100dvh-2rem)] grid-rows-[auto_auto_minmax(min(20rem,70dvh),1fr)] sm:max-w-[56rem]"
        // Focus starts on Close, also where the pages are shown at once (they are the first thing
        // to Tab to, and a reader who opens it to look should not land in them).
        ref={content}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          content.current?.querySelector<HTMLElement>('[data-slot="dialog-close"]')?.focus();
        }}
        onCloseAutoFocus={(e) => {
          if (onClosed?.()) e.preventDefault();
        }}
      >
        <DialogTitle>Compiled PDF</DialogTitle>
        <div className="flex flex-col gap-1 pr-8">
          <DialogDescription>{said.built}</DialogDescription>
          <p role="status" className="text-sm">
            {said.status}
          </p>
        </div>
        {shown ? (
          // `.build` carries the PDF's styles (pdf.css), as in Source's pane; the overrides keep
          // the pane's own frame (padding, border) off it. The pages' box takes what is left of the
          // dialog and scrolls them (pdf.css gives it a height of its own, `flex: none`, which let
          // it grow to the length of the pages, and the dialog cut them off: G1-F14).
          <div className="build flex min-h-0 flex-col !border-0 !bg-transparent !p-0 [&_.pdf]:!h-auto [&_.pdf]:!min-h-0 [&_.pdf]:!flex-[1_1_0%]">
            <PdfView
              src={`/projects/${id}/builds/${shown.id}/pdf`}
              mark={mark && mark.pdf === shown.id ? mark : null}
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
