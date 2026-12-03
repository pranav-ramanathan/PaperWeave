'use client';
// The Pages view's mount point in the editor: a frame as wide as the workspace, and in it the
// view of lib/pages/view.ts, made once the file's text and the paper's faces are there.
import { createElement, useEffect, useRef } from 'react';
import { pageNonce } from '../nonce';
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

/**
 * The Pages view, as wide as the workspace. `source` is the file's shared text and the person's
 * history, null until the editor has them; `editable` is false while the file is shut (not yet
 * arrived, or not this person's to write).
 */
export function PagesView({
  source,
  editable = false,
  label = 'Pages',
}: {
  source?: PagesSource | null;
  editable?: boolean;
  label?: string;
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
    void facesReady().then(() => {
      if (gone) return;
      mounted.current = mountPages(root, source, {
        label: now.current.label,
        editable: now.current.editable,
        nonce: pageNonce(),
        marked: host,
      });
    });
    return () => {
      gone = true;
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
