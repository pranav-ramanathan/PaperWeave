'use client';
// The Pages view's mount point in the editor: a frame as wide as the workspace, and in it the
// view of lib/pages/view.ts, made once the file's text and the paper's faces are there.
import { createElement, useEffect, useRef, useState } from 'react';
import { pageNonce } from '../nonce';
import { hardFeed } from './hardfeed';
import { type ClassFile, classLook, watchClass } from './classlooks';
import { frameFromLook, type Frame } from './sheets';
import {
  approximateNote,
  type PageStyles,
  reportOf,
  type ServedLook,
  stylesFromLook,
} from './styles';
import { type Mounted, mountPages, type PagesSource } from './view';

/** What a paper's look makes of the view: its page, its type, and the note when it is poor. */
type Learned = { frame: Frame; styles: PageStyles; note: string | null };

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The look of the paper's latest build that has a PDF (P07's route), made into a frame and
 * styles. Null where there is no build, no look, or a look that cannot be drawn as pages (D7: no
 * usable columns); `pending` is true while the worker is still making one, so ask again.
 */
async function learn(
  projectId: string,
  signal: AbortSignal,
): Promise<{ learned: Learned | null; pending: boolean }> {
  const none = { learned: null, pending: false };
  try {
    const builds = await fetch(`/projects/${projectId}/builds`, { signal });
    if (!builds.ok) return none;
    const good = ((await builds.json()) as { lastGood: { id: string } | null }).lastGood;
    if (!good) return { learned: null, pending: true };
    const res = await fetch(`/projects/${projectId}/builds/${good.id}/look`, { signal });
    if (res.status === 202) return { learned: null, pending: true };
    if (!res.ok) return none;
    const look = (await res.json()) as ServedLook;
    if (!look.usable) return none;
    return { learned: from(look), pending: false };
  } catch {
    return none;
  }
}

/** A look made into a frame and styles, with the note when it is poor. */
function from(look: ServedLook): Learned {
  const file = { look, report: reportOf(look) };
  const styles = stylesFromLook(file);
  return { frame: frameFromLook(file), styles, note: approximateNote(look, styles) };
}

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
  /**
   * The paper: its look draws the page (without it, the class's checked-in page, `article`), and
   * its builds give the pictures of the blocks Pages cannot draw.
   */
  projectId?: string;
  /** The file shown, as the build names it: where the pictures of hard blocks are asked for. */
  path?: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const mounted = useRef<Mounted | null>(null);
  /** Where the caret was in the view last taken down, and whether it had the keyboard. */
  const kept = useRef<(PagesPlace & { source: PagesSource; focus: boolean }) | null>(null);
  const now = useRef({ editable, label });
  now.current = { editable, label };

  // The paper's own look (the build's): undefined until the first answer, null for none. A look
  // still being made is asked again, and the page is drawn again in it when it comes.
  const [own, setOwn] = useState<Learned | null | undefined>(projectId ? undefined : null);
  useEffect(() => {
    if (!projectId) return;
    const stop = new AbortController();
    void (async () => {
      for (let tries = 0; tries < 20 && !stop.signal.aborted; tries++) {
        const got = await learn(projectId, stop.signal);
        if (stop.signal.aborted) return;
        if (got.learned || !got.pending) return setOwn(got.learned);
        await pause(3000);
      }
    })();
    return () => stop.abort();
  }, [projectId]);

  // The class's checked-in look, for the page until the paper has a look of its own. The class
  // is read from the text, and the text arrives after the source is made (the file is shut until
  // it has arrived): so it is read again as the text changes, until there is a text to read.
  const [file, setFile] = useState<ClassFile | null | undefined>(undefined);
  useEffect(() => {
    if (!source) return setFile(undefined);
    // An empty file that has arrived (it is open to writing) is empty: no class, for now.
    return watchClass(source.ytext, setFile, editable ? null : undefined);
  }, [source, editable]);
  const [checked, setChecked] = useState<Learned | null | undefined>(undefined);
  useEffect(() => {
    if (file === undefined) return setChecked(undefined);
    let gone = false;
    void classLook(file).then((look) => {
      if (!gone) setChecked(look ? from(look) : null);
    });
    return () => {
      gone = true;
    };
  }, [file]);

  // The look the page is drawn in: the paper's own when it has one, else the class's. Undefined,
  // and the page not yet drawn, while neither is known.
  const learned = own ?? checked;

  useEffect(() => {
    const host = frame.current;
    if (!source || !host || learned === undefined) return;
    let gone = false;
    const root = document.createElement('div');
    host.append(root);
    // The builds of the paper, for the pictures of the blocks Pages cannot draw (P31).
    const feed = projectId ? hardFeed({ url: `/projects/${projectId}/builds` }) : undefined;
    const note = document.createElement('p');
    note.className = 'pages-note';
    note.setAttribute('role', 'status');
    note.hidden = !learned?.note;
    note.textContent = learned?.note ?? '';
    host.prepend(note);
    void facesReady().then(() => {
      if (gone) return;
      mounted.current = mountPages(root, source, {
        frame: learned?.frame,
        styles: learned?.styles,
        label: now.current.label,
        editable: now.current.editable,
        nonce: pageNonce(),
        marked: host,
        feed,
        path: path?.replace(/^\/+/, ''),
      });
      const m = mounted.current;
      const at = handle?.current;
      if (at) at.read = () => m.place();
      // The toggle's place; or else, where this view replaces one drawn in another look (the
      // paper's own look arrives after the class's), the caret where it was in that one, with the
      // keyboard if it had it. Without it the caret, and the keyboard, were lost on the redraw.
      const again = kept.current?.source === source ? kept.current : null;
      kept.current = null;
      const start = at?.start ? { ...at.start, focus: true } : again;
      if (at) at.start = null;
      if (start) {
        m.select(start.anchor, start.head, start.focus);
        // The sheets are laid out a moment after the first draw: the place is brought into
        // view again once they are where they will stay.
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (!gone) m.select(start.anchor, start.head, start.focus);
          }),
        );
      }
    });
    return () => {
      gone = true;
      feed?.stop();
      if (handle?.current) handle.current.read = () => null;
      const m = mounted.current;
      if (m) kept.current = { source, ...m.place(), focus: m.view.hasFocus() };
      mounted.current?.destroy();
      mounted.current = null;
      root.remove();
      note.remove();
    };
  }, [source, learned]);

  useEffect(() => mounted.current?.setEditable(editable), [editable]);

  return createElement('div', {
    ref: frame,
    className: 'pages-view',
    'data-testid': 'pages-view',
    role: 'group',
    'aria-label': 'Pages',
  });
}
