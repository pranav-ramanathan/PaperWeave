'use client';
// The Pages view's mount point in the editor: a frame as wide as the workspace, and in it the
// view of lib/pages/view.ts, made once the file's text and the paper's faces are there.
import { createElement, useEffect, useRef, useState } from 'react';
import { pageNonce } from '../nonce';
import { type HardFeed, hardFeed } from './hardfeed';
import { MINI_CLASS } from './mini-editor';
import { type ClassFile, classLook, watchClass } from './classlooks';
import { frameFromLook, type Frame } from './sheets';
import { declareServedFaces, facesOf, loadFaces, type WantedFace } from './servedfonts';
import {
  APPROXIMATE_FONTS,
  approximateNote,
  type PageStyles,
  reportOf,
  type ServedLook,
  stylesFromLook,
} from './styles';
import { type Mounted, mountPages, type PagesSource } from './view';

/** Whether a field (a formula's or a hard block's LaTeX) is open in the view under `host`. */
const fieldOpen = (host: HTMLElement) => !!host.querySelector(`.${MINI_CLASS}`);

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

/**
 * The faces the galley measures with are loaded before the first layout (and again on change):
 * the app's own, and the served faces of the look (servedfonts.ts). Gives back the look's faces
 * that are not there to draw with, which are then drawn in their stand-ins; it waits for them at
 * most `FACES_WAIT_MS`, and never for ever.
 */
async function facesReady(styles: PageStyles | undefined): Promise<WantedFace[]> {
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
  const wanted = facesOf(styles);
  if (!wanted.length) return [];
  if (!(await declareServedFaces(pageNonce()))) return wanted;
  return loadFaces(wanted);
}

/**
 * Where the boxes the view scrolls in (its pane, the page) are scrolled now, to be put back after
 * the view is drawn again.
 */
function keepScroll(el: HTMLElement) {
  const at: [Element, number, number][] = [];
  for (let box: Element | null = el; box; box = box.parentElement)
    if (box.scrollTop || box.scrollLeft) at.push([box, box.scrollTop, box.scrollLeft]);
  return () => {
    for (const [box, top, left] of at) box.scrollTo(left, top);
  };
}

/** The view on screen, with what it was drawn in. */
type OnScreen = { mounted: Mounted; root: HTMLElement; note: HTMLElement; source: PagesSource };

function takeDown(v: OnScreen) {
  v.mounted.destroy();
  v.root.remove();
  v.note.remove();
}

/** A place in the file's text, as the toggle carries it between Pages and Source. */
export type PagesPlace = { anchor: number; head: number };
/**
 * How the editor's frame reaches into the view: `start` is the place to put the caret on once
 * the view is drawn (taken, then cleared); `read` is where the caret is now, null while no view
 * is mounted. `held` is where the toolbar's tools act (view.ts, G1-F6), null while no view is
 * mounted; `land` gives the keyboard back to the text, with the caret at a place or where it was.
 */
export type PagesHandle = {
  start: PagesPlace | null;
  read: () => PagesPlace | null;
  held: () => PagesPlace | 'gone' | 'new' | null;
  land: (at: PagesPlace | null) => void;
};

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
      // Still being made after a minute: none, for this view. The class's look stays.
      if (!stop.signal.aborted) setOwn(null);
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

  // The builds of the paper, for the pictures of the blocks Pages cannot draw (P31): one feed for
  // as long as the paper is shown. A view drawn again (in a new look) starts from the pictures the
  // last one had; with a feed of its own it started from none, and showed every block's source
  // until its first answer came.
  const [feed, setFeed] = useState<HardFeed | undefined>(undefined);
  useEffect(() => {
    if (!projectId) return;
    const made = hardFeed({ url: `/projects/${projectId}/builds` });
    setFeed(made);
    return () => {
      made.stop();
      setFeed(undefined);
    };
  }, [projectId]);

  // The look the view is drawn in. A new one is drawn by taking the view down and making it again,
  // and that would take an open field (a formula's or a hard block's LaTeX) down with it, and what
  // was typed in it: a look that arrives while one is open waits until it is closed.
  const [shown, setShown] = useState(learned);
  useEffect(() => {
    if (learned === shown) return;
    const host = frame.current;
    if (!host || !fieldOpen(host)) return setShown(learned);
    const watch = new MutationObserver(() => {
      if (!fieldOpen(host)) setShown(learned);
    });
    watch.observe(host, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [learned, shown]);

  // The view on screen. A redraw (a new look, a new file) leaves it there, taking clicks and keys,
  // until the new one is drawn, and takes it down in the same task. The new one waits for its
  // faces first; taken down before that, there was a moment with no view at all, and a click or a
  // key in it went nowhere.
  const onScreen = useRef<OnScreen | null>(null);
  /** The look the view on screen was drawn in; undefined while there is none. */
  const [drawn, setDrawn] = useState<Learned | null | undefined>(undefined);
  const clear = () => {
    if (onScreen.current) takeDown(onScreen.current);
    onScreen.current = null;
    setDrawn(undefined);
    mounted.current = null;
    if (handle?.current)
      Object.assign(handle.current, { read: () => null, held: () => null, land: () => {} });
  };

  useEffect(() => {
    const host = frame.current;
    // Nothing to show: nothing shown.
    if (!source || !host || shown === undefined) return clear();
    let gone = false;
    let watch: MutationObserver | null = null;
    const root = document.createElement('div');
    const note = document.createElement('p');
    note.className = 'pages-note';
    note.setAttribute('role', 'status');
    note.hidden = !shown?.note;
    note.textContent = shown?.note ?? '';
    void facesReady(shown?.styles).then((missing) => {
      if (gone) return;
      // A face of the look that is not here is drawn in its stand-in, and that is said (D7).
      if (missing.length && note.hidden) {
        note.textContent = APPROXIMATE_FONTS;
        note.hidden = false;
      }
      // A field opened in the view on screen while the faces loaded (the look had arrived with
      // none open): it is taken down with the view, and what the person was doing in it with it
      // (G1-F9: a formula clicked open in that moment closed under them). The redraw waits until
      // it is closed, as the look's arrival does.
      const swap = () => {
        const was = onScreen.current;
        // A redraw leaves the page where it was on screen. Before, the page moved under the pointer
        // as the paper's look arrived: with the old view taken down the page was scrolled back as
        // far as the new one's height then allowed (321 px in one run), and then to the caret, so
        // a press meant for a line on page 2 put the caret on page 1.
        const scrolled = was ? keepScroll(host) : null;
        if (was) {
          const old = was.mounted;
          kept.current = { source: was.source, ...old.place(), focus: old.view.hasFocus() };
          takeDown(was);
        }
        host.prepend(note);
        host.append(root);
        const m = (mounted.current = mountPages(root, source, {
          frame: shown?.frame,
          styles: shown?.styles,
          label: now.current.label,
          editable: now.current.editable,
          nonce: pageNonce(),
          marked: host,
          feed,
          path: path?.replace(/^\/+/, ''),
        }));
        onScreen.current = { mounted: m, root, note, source };
        setDrawn(shown);
        const at = handle?.current;
        if (at) {
          at.read = () => m.place();
          at.held = () => m.held();
          at.land = (p) => (p ? m.select(p.anchor, p.head) : m.view.focus());
        }
        // The toggle's place; or else, where this view replaces one drawn in another look (the
        // paper's own look arrives after the class's), the caret where it was in that one, with the
        // keyboard if it had it. Without it the caret, and the keyboard, were lost on the redraw.
        const again = kept.current?.source === source ? kept.current : null;
        kept.current = null;
        const toggled = !!at?.start;
        const start = at?.start ? { ...at.start, focus: true } : again;
        if (at) at.start = null;
        // The toggle's place is brought into view. The caret of a redraw is kept, and not scrolled
        // to: the page stays where the person had it, whether the caret is on screen or not.
        if (start && !toggled) m.select(start.anchor, start.head, start.focus, false);
        scrolled?.();
        if (start && toggled) {
          m.select(start.anchor, start.head, start.focus);
          // The sheets are laid out a moment after the first draw: the place is brought into
          // view again once they are where they will stay. Only if nothing has moved it since: a
          // key typed in those two frames (the view is drawn again as the paper's look arrives,
          // often mid-word) was otherwise left behind, the caret put back before it, and the rest
          // of the word typed in front of it.
          const { doc, selection } = m.view.state;
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              const now = m.view.state;
              if (gone || now.doc !== doc || !now.selection.eq(selection)) return;
              m.select(start.anchor, start.head, start.focus);
            }),
          );
        }
      };
      if (!onScreen.current || !fieldOpen(host)) return swap();
      watch = new MutationObserver(() => {
        if (fieldOpen(host)) return;
        watch?.disconnect();
        watch = null;
        if (!gone) swap();
      });
      watch.observe(host, { childList: true, subtree: true });
    });
    return () => {
      gone = true;
      watch?.disconnect();
    };
  }, [source, shown, feed]);

  // The frame goes: the view on screen goes with it.
  useEffect(() => clear, []);

  useEffect(() => mounted.current?.setEditable(editable), [editable]);

  // Whether the view on screen is in the look it keeps: `final` once the paper's own look is known
  // (one, or none to be had) and the view is drawn in it; `pending` while a redraw in a new look is
  // still to come. That redraw is a new view, which settles on the builds again and fades in the
  // lines it moves (settle.ts): what is on screen before it is not the page as it stays. Tests
  // wait on it to read the page at rest (pages-reflow's axe).
  const look = own !== undefined && drawn !== undefined && drawn === learned ? 'final' : 'pending';

  return createElement('div', {
    ref: frame,
    className: 'pages-view',
    'data-testid': 'pages-view',
    'data-look': look,
    role: 'group',
    'aria-label': 'Pages',
  });
}
