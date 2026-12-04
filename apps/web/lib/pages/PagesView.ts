'use client';
// The Pages view's mount point in the editor: a frame as wide as the workspace, and in it the
// view of lib/pages/view.ts, made once the file's text and the paper's faces are there.
import { createElement, useEffect, useRef } from 'react';
import { pageNonce } from '../nonce';
import { hardFeed } from './hardfeed';
import { type Mounted, mountPages, type PagesSource } from './view';

/** The faces the galley measures with are loaded before the first layout (and again on change). */
async function facesReady() {
  await document.fonts.ready;
  const css = getComputedStyle(document.documentElement);
  const first = (name: string) => css.getPropertyValue(name).split(',')[0].trim();
  const faces = [first('--pw-font-serif'), first('--pw-font-mono')].filter(Boolean);
  // Only the page's own faces: their fallbacks are the machine's, and asking for one that is
  // not there fails.
  await Promise.all(
    faces.flatMap((family) =>
      ['400', 'italic 400', '700'].map((w) =>
        document.fonts.load(`${w} 16px ${family}`).catch(() => []),
      ),
    ),
  );
}

/** A place in the file's text, as the toggle carries it between Pages and Source. */
export type PagesPlace = { anchor: number; head: number };
/**
 * How the editor's frame reaches into the view: `start` is the place to put the caret on once
 * the view is drawn (taken, then cleared); `read` is where the caret is now, null while no view
 * is mounted.
 */
export type PagesHandle = { start: PagesPlace | null; read: () => PagesPlace | null };

/**
 * The Pages view, as wide as the workspace. `source` is the file's shared text and the person's
 * history, null until the editor has them; `editable` is false while the file is shut (not yet
 * arrived, or not this person's to write).
 */
export function PagesView({
  source,
  editable = false,
  label = 'Pages',
  handle,
  projectId,
  path,
}: {
  source?: PagesSource | null;
  editable?: boolean;
  label?: string;
  handle?: { current: PagesHandle };
  /** The paper and the file shown: where the pictures of hard blocks are asked for. */
  projectId?: string;
  path?: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const mounted = useRef<Mounted | null>(null);
  const now = useRef({ editable, label });
  now.current = { editable, label };

  useEffect(() => {
    const host = frame.current;
    if (!source || !host) return;
    let gone = false;
    const root = document.createElement('div');
    host.append(root);
    // The builds of the paper, for the pictures of the blocks Pages cannot draw (P31).
    const feed = projectId ? hardFeed({ url: `/projects/${projectId}/builds` }) : undefined;
    void facesReady().then(() => {
      if (gone) return;
      mounted.current = mountPages(root, source, {
        label: now.current.label,
        editable: now.current.editable,
        nonce: pageNonce(),
        marked: host,
        feed,
        path: path?.replace(/^\/+/, ''),
      });
      const m = mounted.current;
      const at = handle?.current;
      if (at) {
        at.read = () => m.place();
        const start = at.start;
        at.start = null;
        if (start) {
          m.select(start.anchor, start.head);
          // The sheets are laid out a moment after the first draw: the place is brought into
          // view again once they are where they will stay.
          requestAnimationFrame(() =>
            requestAnimationFrame(() => m.select(start.anchor, start.head)),
          );
        }
      }
    });
    return () => {
      gone = true;
      feed?.stop();
      if (handle?.current) handle.current.read = () => null;
      mounted.current?.destroy();
      mounted.current = null;
      root.remove();
    };
  }, [source]);

  useEffect(() => mounted.current?.setEditable(editable), [editable]);

  return createElement('div', {
    ref: frame,
    className: 'pages-view',
    'data-testid': 'pages-view',
    role: 'group',
    'aria-label': 'Pages',
  });
}
