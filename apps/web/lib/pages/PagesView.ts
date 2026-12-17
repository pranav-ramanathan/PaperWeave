'use client';
// The Pages view's mount point in the editor: a frame as wide as the workspace, and in it the
// view of lib/pages/view.ts, made once the file's text and the paper's faces are there.
//
// What the page says is said off the page: a PDF has no banners, so the page area shows only the
// page (the owner's decision of 9 December, which replaces D7's notes above the pages: "notes leave
// the sheet; one indicator stays outside the sheet"). In the editor's toolbar row, which stays on
// screen as the pages scroll (toolbar.css), is the page's bar: one quiet indicator and the status
// beside it (written by the settle feature, features/settle.ts), and the page's messages, such as
// an edit it refused. The indicator opens the details: what is not drawn as in the PDF, a failed
// build's line, the notes on the paper's look or on why the file is shown alone, and the paper's
// setup. The bar is kept from one view to the next, so that a view drawn again in a new look does
// not say again what was said. Before, the bar was stuck at the top of the pane over the pages,
// and the notes and the setup sat above page 1. Where the frame has no toolbar (the spike), the
// bar is above the pages, as it was.
import { createElement, useEffect, useMemo, useRef, useState } from 'react';
import { pageNonce } from '../nonce';
import { onBuilds, type OwnLook, ownLookAfter, untilMade } from './settle';
import { lookShown } from './honest';
import { type HardFeed, hardFeed } from './hardfeed';
import { MINI_CLASS } from './mini-editor';
import { PART_CLASS } from './nodes/footnote';
import { printedNumberSuffix } from './nodes/heading';
import { type ClassFile, classLook, sameAsClass, watchClass } from './classlooks';
import { frameFromLook, type Frame } from './sheets';
import {
  declareServedFaces,
  FACES_WAIT_MS,
  facesOf,
  loadFaces,
  type WantedFace,
} from './servedfonts';
import {
  APPROXIMATE_FONTS,
  approximateNote,
  type PageStyles,
  reportOf,
  type ServedLook,
  stylesFromLook,
} from './styles';
import { type Mounted, mountPages, type PagesSource } from './view';
import type { Refused, SourceRange } from './stretch';
import { keepStuck } from './stuck';

/** How long what the view says stays on screen before it fades (`fadeLater`). */
const SAID_MS = 4000;

/**
 * Whether a field is open in the view under `host`: a formula's or a hard block's LaTeX, or a part
 * typed in an editor of its own with the keyboard (footnote.ts `partEditor`): a title block's field
 * (P20), a table's cell, a figure's caption or a note (FIELDOPEN-PARTS). These are typed in place,
 * and drawing the view again took the field down mid-word: the keys after it went nowhere (and the
 * new view matched a half-typed title against the old build's print, found it nowhere and showed
 * the picture).
 */
const fieldOpen = (host: HTMLElement) => {
  if (host.querySelector(`.${MINI_CLASS}`)) return true;
  const at = document.activeElement;
  return !!at && host.contains(at) && !!at.closest(`.${PART_CLASS}`);
};

/**
 * `go`, once no field is open under `host`: as a field closes (it leaves the page), or as the
 * keyboard leaves a part's field (nothing in the page changes then). Where the keyboard went is
 * looked at once it has landed: a Tab from the title to an author, or from a cell to the next, is
 * still in a field. Returns how to stop waiting.
 */
const whenNoField = (host: HTMLElement, go: () => void) => {
  let timer = 0;
  const stop = () => {
    watch.disconnect();
    host.removeEventListener('focusout', left);
    clearTimeout(timer);
  };
  const check = () => {
    if (fieldOpen(host)) return;
    stop();
    go();
  };
  const watch = new MutationObserver(check);
  const left = () => {
    clearTimeout(timer);
    timer = window.setTimeout(check, 0);
  };
  watch.observe(host, { childList: true, subtree: true });
  host.addEventListener('focusout', left);
  return stop;
};

/**
 * What a paper's look makes of the view: its page, its type, and the note when it is poor. `same`
 * is the paper's setup as the look reads it (`setupOf`): two looks with the same setup are the
 * same look, and the page is not drawn again for the second.
 */
type Learned = {
  frame: Frame;
  styles: PageStyles;
  note: string | null;
  same: string;
  look: ServedLook;
};

/**
 * The paper's own look as far as it is known: `build` is the build whose look was read last, and
 * `learned` what it makes of the view (null: that build has no look that can be drawn as pages,
 * D7: no usable columns). A build with no look at all leaves the look of the build before it
 * (`ownLookAfter`, settle.ts).
 */
type Own = OwnLook<Learned>;

/**
 * How often a look the worker is still making is asked for again, for the first minute; then
 * further apart, until it comes (settle.ts `untilMade`).
 */
const LOOK_AGAIN_MS = 500;

/**
 * The look of a build (P07's route), made into a frame and styles. Null where it has one that
 * cannot be drawn as pages, or none (`none`: the server had no look to give, or did not answer);
 * `pending` while the worker is still making it, so ask again.
 */
async function learn(
  projectId: string,
  build: string,
  signal: AbortSignal,
): Promise<{ learned: Learned | null; pending: boolean; none?: boolean }> {
  const none = { learned: null, pending: false, none: true };
  try {
    const res = await fetch(`/projects/${projectId}/builds/${build}/look`, { signal });
    if (res.status === 202) return { learned: null, pending: true };
    if (!res.ok) return none;
    const look = (await res.json()) as ServedLook;
    if (!look.usable) return { learned: null, pending: false };
    return { learned: from(look), pending: false };
  } catch {
    return none;
  }
}

/**
 * The statistics of a look: how much of the text was in each font, how many headings were
 * measured and how far apart they were, how many lines agreed. They move with the text, build
 * to build (the generated 30-page paper: `shareOfChars` 0.76 then 0.73, a section's space above
 * 34.4 then 33.8 pt), while the paper's setup does not.
 */
const STATISTICS = new Set([
  'agree',
  'n',
  'found',
  'shareOfChars',
  'aboveAgree',
  'above',
  'below',
  'fonts',
  'chars',
  'ms',
  'from',
  'columnChanges',
  // A theorem's first head as printed, and the space after a head, stretched with its line (P32).
  'sample',
  'gap',
]);

/**
 * The paper's setup as a look reads it: its page, columns, margins, text block, type and TeX's
 * own numbers, without the statistics that move with the text. A new build whose look has the
 * same setup is drawn in the look the page has: drawing the page again for every build (it was,
 * at first, here) took the view down under the person typing whenever a heading's measured
 * space moved by half a point.
 */
const setupOf = (look: ServedLook) =>
  JSON.stringify(look, (key, value) => {
    if (key === 'numberSample') return printedNumberSuffix(value) || undefined;
    return STATISTICS.has(key) ? undefined : value;
  });

/** A look made into a frame and styles, with the note when it is poor. */
function from(look: ServedLook): Learned {
  const file = { look, report: reportOf(look) };
  const styles = stylesFromLook(file);
  const frame = frameFromLook(file);
  return {
    frame,
    styles,
    note: approximateNote(look, styles),
    // The typewriter face is read from the fonts, which the setup leaves out as statistics.
    same: setupOf(look) + (styles.mono?.family ?? ''),
    look,
  };
}

/**
 * A paper too short to confirm what TeX said of its page, whose page is its class's checked-in
 * one (the same paper, columns and type), is measured by its class: its note goes. The
 * same object comes back for the same two looks, so that the view is not drawn again.
 */
const confirmed = new WeakMap<Learned, WeakMap<Learned, Learned>>();
function confirmedBy(own: Learned | null | undefined, cls: Learned | null | undefined) {
  if (!own || !cls || own === cls) return own;
  const { look } = own;
  if (look.confidence !== 'low' || look.reasons.some((r) => r !== 'few-lines')) return own;
  if (!sameAsClass(look, cls.look)) return own;
  let by = confirmed.get(own);
  if (!by) confirmed.set(own, (by = new WeakMap()));
  let made = by.get(cls);
  if (!made) {
    const sure: ServedLook = { ...look, confidence: 'high', reasons: [] };
    by.set(cls, (made = { ...own, note: approximateNote(sure, own.styles) }));
  }
  return made;
}

/**
 * The page's bar, made once for the frame: what the page says (its messages, and the Undo of one
 * that stays), the indicator, and the details it opens. The status goes after the indicator
 * (features/settle.ts), and what it lists in the details.
 */
function makeBar() {
  const bar = document.createElement('div');
  bar.className = 'pages-bar';
  // Not a <p>: the paper's paragraphs are the only paragraphs of the view.
  const said = document.createElement('div');
  said.className = 'pg-said';
  // What the page says to the person (an edit it refused, a field it opened): read out, and on
  // screen until the text changes or the next thing is said.
  said.setAttribute('aria-live', 'polite');
  said.setAttribute('aria-atomic', 'true');
  // The Undo of a notice that stays (what was kept as text, G1-F24): beside it, not in it, so
  // that the notice is read as its words.
  const undo = document.createElement('button');
  undo.type = 'button';
  undo.className = 'pg-said-undo';
  undo.textContent = 'Undo';
  undo.hidden = true;
  // Pressing it must not take the caret out of the text.
  undo.addEventListener('mousedown', (e) => e.preventDefault());
  // The indicator: a dot in the colour of the status, which opens the details. A button of the
  // toolbar (its arrows reach it); the details are not, and are reached with Tab once open.
  const details = document.createElement('div');
  details.className = 'pg-details';
  details.id = `pg-details-${Math.random().toString(36).slice(2)}`;
  details.dataset.toolbarApart = '';
  details.hidden = true;
  const dot = document.createElement('button');
  dot.type = 'button';
  dot.className = 'pg-indicator';
  dot.setAttribute('aria-label', 'Pages details');
  dot.setAttribute('aria-expanded', 'false');
  dot.setAttribute('aria-controls', details.id);
  bar.append(said, undo, dot, details);
  const away = (e: Event) => {
    if (!(e.target instanceof Node) || !bar.contains(e.target)) shut();
  };
  // A mouse click can open details while focus stays in the editor.
  const escape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    shut();
    if (e.target instanceof Node && bar.contains(e.target)) dot.focus();
  };
  let open = false;
  const show = (now: boolean) => {
    open = now;
    dot.setAttribute('aria-expanded', String(open));
    details.hidden = !open;
    if (open) {
      document.addEventListener('pointerdown', away, true);
      document.addEventListener('focusin', away, true);
      document.addEventListener('keydown', escape, true);
    } else {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('focusin', away, true);
      document.removeEventListener('keydown', escape, true);
    }
  };
  const shut = () => show(false);
  details.addEventListener('click', (e) => {
    // Safari can leave focus in the editor when a button is clicked, with no new focus event.
    if (
      open &&
      e.target instanceof Element &&
      e.target.closest('button:not(:disabled)') &&
      !bar.contains(document.activeElement)
    )
      shut();
  });
  dot.addEventListener('click', () => show(!open));
  // The status's words open them too: they are what the dot is about.
  bar.addEventListener('click', (e) => {
    if (e.target instanceof Element && e.target.closest('.pg-status')) show(!open);
  });
  /** Say on the dot whether the details hold a note (the look's, or why the file is alone). */
  const noted = () => {
    const notes = [...details.querySelectorAll<HTMLElement>('.pages-note')].filter(
      (n) => !n.hidden,
    ).length;
    dot.setAttribute('aria-label', notes ? 'Pages details, with a note' : 'Pages details');
    if (notes) dot.dataset.noted = '';
    else delete dot.dataset.noted;
  };
  return { bar, said, undo, dot, details, noted, shut };
}

/**
 * The faces the galley measures with are loaded before the first layout (and again on change):
 * the app's own, and the served faces of the look (servedfonts.ts). Gives back the look's faces
 * that are not there to draw with, which are then drawn in their stand-ins; it waits for them at
 * most `FACES_WAIT_MS`, and never for ever.
 */
async function facesReady(styles: PageStyles | undefined): Promise<WantedFace[]> {
  // Each wait is bounded too. `fonts.ready` waits for every face the page is loading, and a view
  // drawn again while one of the paper's faces was still on its way (the italic, slow to come)
  // waited for it with no end: the page stayed in the old view, or with none, and never final.
  await within(document.fonts.ready);
  const css = getComputedStyle(document.documentElement);
  const first = (name: string) => css.getPropertyValue(name).split(',')[0].trim();
  const faces = [first('--pw-font-serif'), first('--pw-font-mono')].filter(Boolean);
  // Only the page's own faces: their fallbacks are the machine's, and asking for one that is
  // not there fails.
  await within(
    Promise.all(
      faces.flatMap((family) =>
        ['400', 'italic 400', '700'].map((w) =>
          document.fonts.load(`${w} 16px ${family}`).catch(() => []),
        ),
      ),
    ),
  );
  const wanted = facesOf(styles);
  if (!wanted.length) return [];
  if (!(await declareServedFaces(pageNonce()))) return wanted;
  return loadFaces(wanted);
}

/** `p`, or nothing once `FACES_WAIT_MS` have gone by. */
function within(p: Promise<unknown>): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise((r) => (timer = setTimeout(r, FACES_WAIT_MS)))]).finally(() =>
    clearTimeout(timer),
  );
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
  read: (destination?: 'source') => PagesPlace | null;
  held: () => PagesPlace | 'gone' | 'new' | null;
  /**
   * The keyboard back to the text: at a place in the file's text, or at the caret (null), which is
   * brought into view below the bars that stay on screen. `third`: a jump (the outline, a link
   * to a line), which puts the place a third of the way down the view (G1-F28).
   */
  land: (at: PagesPlace | null, how?: 'nearest' | 'third') => void;
  /** What a comment or a proposal made now is about (`Mounted.stretch`, G1-F30). */
  stretch: () => SourceRange | Refused | null;
  /**
   * Select a stretch of the file's text on the page, scrolled to, with the keyboard (G1-F30).
   * While no view is drawn, the stretch is the `start` of the next one.
   */
  select: (from: number, to: number) => void;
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
  slot,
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
  /**
   * Where the page's bar goes: a place in the editor's toolbar row, off the page. Without one (a
   * frame with no toolbar), the bar is above the pages.
   */
  slot?: { current: HTMLElement | null };
}) {
  const frame = useRef<HTMLDivElement>(null);
  const mounted = useRef<Mounted | null>(null);
  /** Where the caret was in the view last taken down, and whether it had the keyboard. */
  const kept = useRef<(PagesPlace & { source: PagesSource; focus: boolean }) | null>(null);
  const now = useRef({ editable, label });
  now.current = { editable, label };

  // The paper's own look: the look of its latest build that has a PDF, read again for every new
  // one as the build pane hears it (G1-F7: the status says "Matches the PDF" only over a page in
  // the latest build's look). Undefined until a build has one. A look still being made is asked
  // again. A build whose look has the same setup as the one drawn changes nothing on screen (its
  // statistics move with the text: `setupOf`); a build whose setup changed (the class, its options,
  // the page) has the page drawn again.
  const [own, setOwn] = useState<Own | undefined>(undefined);
  useEffect(() => {
    if (!projectId) return;
    const stop = new AbortController();
    let wanted: string | null = null;
    // Until the look of `build` comes, the page keeps the look it has: the look of a build before
    // (a paper's look rarely changes, and taking it away would draw the page again in the class's),
    // or the class's. The status says the build is still on its way meanwhile (honest.ts). The
    // look is asked for until it comes, however late the worker makes it: it was given up on
    // after a minute, and the page was then in the class's look until a reload.
    const follow = async (build: string) => {
      const got = await untilMade(
        () => learn(projectId, build, stop.signal),
        () => stop.signal.aborted || wanted !== build,
        LOOK_AGAIN_MS,
      );
      if (got) setOwn((was) => ownLookAfter(was, build, got));
    };
    const off = onBuilds((h) => {
      const last = h?.lastGood;
      const build = last?.status === 'succeeded' && last.hasPdf ? last.id : null;
      if (!build || build === wanted) return;
      wanted = build;
      void follow(build);
    });
    return () => {
      off();
      stop.abort();
    };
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
  const learned = confirmedBy(own?.learned, checked) ?? checked;

  // The builds of the paper, for the pictures of the blocks Pages cannot draw (P31): one feed for
  // as long as the paper is shown. A view drawn again (in a new look) starts from the pictures the
  // last one had; with a feed of its own it started from none, and showed every block's source
  // until its first answer came.
  const [feed, setFeed] = useState<HardFeed | undefined>(undefined);
  useEffect(() => {
    if (!projectId) return;
    const made = hardFeed({ url: `/projects/${projectId}/builds`, coordinated: true });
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
    return whenNoField(host, () => setShown(learned));
  }, [learned, shown]);

  // The page's bar and the box the sheets scroll sideways in: made once for the frame.
  const parts = useRef<{
    bar: HTMLElement;
    said: HTMLElement;
    undo: HTMLButtonElement;
    details: HTMLElement;
    /** Say on the indicator whether the details hold a note. */
    noted: () => void;
    /** Shut the details. */
    shut: () => void;
    scroll: HTMLElement;
    /** The notice shown stays when the text changes (it has an Undo). */
    stays: boolean;
    /** When what is said fades from the screen (`SAID_MS`). */
    fading: number;
  } | null>(null);
  /**
   * What is said is on screen for a few seconds, then fades (G1-F28: "End of paper" stayed 8 s
   * and more, over a line of the paper). It is still there to be read: the live region keeps its
   * words, and they come back with the next thing said. A notice with an Undo stays.
   */
  const fadeLater = (p: NonNullable<typeof parts.current>) => {
    clearTimeout(p.fading);
    p.said.removeAttribute('data-faded');
    if (p.said.textContent && !p.stays)
      p.fading = window.setTimeout(() => p.said.setAttribute('data-faded', ''), SAID_MS);
  };
  /** Why the page shows the open file alone, as a note for the details (`source.alone`). */
  const alone = useRef<HTMLElement | null>(null);
  const partsOf = (host: HTMLElement) => {
    if (!parts.current) {
      const { bar, said, undo, details, noted, shut } = makeBar();
      const scroll = document.createElement('div');
      scroll.className = 'pages-scroll';
      parts.current = { bar, said, undo, details, noted, shut, scroll, stays: false, fading: 0 };
      if (alone.current) details.prepend(alone.current);
    }
    const p = parts.current;
    if (p.scroll.parentElement !== host) host.append(p.scroll);
    // In the toolbar's row where the frame has one; else above the pages.
    const into = slot?.current ?? host;
    if (p.bar.parentElement !== into) into.insertBefore(p.bar, into === host ? p.scroll : null);
    p.noted();
    return p;
  };
  // What the view says goes in the bar, in the toolbar's row, which stays on screen (G1-F7) and is
  // off the page. Cleared when the text changes, unless it is a notice with an Undo (what was kept
  // as text, G1-F24): that one stays until the next thing is said, or the one who said it takes
  // it away. Before, "Typed as text: \\foo" was gone at the next key.
  const said = useMemo(
    () =>
      source && {
        ...source,
        say(message: string, note?: { label: string; undo(): void }) {
          const p = parts.current;
          if (!p) return;
          if (p.said.textContent !== message) p.said.textContent = message;
          // Its words in full under the pointer: the row cuts them short where it has no room.
          p.said.title = message;
          p.stays = !!note && !!message;
          p.undo.hidden = !p.stays;
          p.undo.onclick = note ? () => note.undo() : null;
          if (note) p.undo.setAttribute('aria-label', note.label);
          fadeLater(p);
        },
        unsay(message: string) {
          const p = parts.current;
          if (!p || p.said.textContent !== message) return;
          p.said.textContent = '';
          p.said.removeAttribute('title');
          p.stays = false;
          p.undo.hidden = true;
          p.undo.onclick = null;
        },
      },
    [source],
  );
  useEffect(() => {
    if (!source) return;
    const clear = () => {
      if (parts.current?.stays) return;
      const el = parts.current?.said;
      if (el?.textContent) el.textContent = '';
    };
    source.ytext.observe(clear);
    return () => source.ytext.unobserve(clear);
  }, [source]);

  // Why the page shows the open file alone, where it is a file of a paper of several (paper.ts):
  // a note in the indicator's details, as the look's is, for as long as the page is shown.
  useEffect(() => {
    if (!source?.alone) return;
    const note = document.createElement('p');
    note.className = 'pages-note';
    note.textContent = source.alone;
    alone.current = note;
    parts.current?.details.prepend(note);
    parts.current?.noted();
    return () => {
      note.remove();
      if (alone.current === note) alone.current = null;
      parts.current?.noted();
    };
  }, [source]);

  // Which look the view is drawn in, against the latest build's (honest.ts): the status reads it.
  // The look the view on screen was drawn in, and its note.
  const drawnIn = useRef<{ look: Learned | null; note: string | null } | null>(null);
  const tellLook = () =>
    lookShown({
      build: own?.build ?? null,
      // Not the look of a build before, kept where this build has none.
      own:
        !!own?.learned && !own.older && drawnIn.current?.look === confirmedBy(own.learned, checked),
      note: drawnIn.current?.note ?? null,
    });
  const tell = useRef(tellLook);
  tell.current = tellLook;
  useEffect(() => tell.current(), [own, checked]);
  useEffect(() => () => lookShown({ build: null, own: false, note: null }), []);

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
    parts.current?.noted();
    setDrawn(undefined);
    mounted.current = null;
    const at = handle?.current;
    if (at)
      Object.assign(at, {
        read: () => null,
        held: () => null,
        land: () => {},
        stretch: () => null,
        // Selected once a view is drawn again (`start`).
        select: (from: number, to: number) => void (at.start = { anchor: from, head: to }),
      });
  };

  useEffect(() => {
    const host = frame.current;
    // Nothing to show: nothing shown.
    if (!source || !said || !host || shown === undefined) return clear();
    let gone = false;
    let watch: (() => void) | null = null;
    const root = document.createElement('div');
    const note = document.createElement('p');
    note.className = 'pages-note';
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
        const { bar, scroll, details, noted } = partsOf(host);
        const scrolled = was ? keepScroll(scroll) : null;
        if (was) {
          const old = was.mounted;
          kept.current = { source: was.source, ...old.place(), focus: old.view.hasFocus() };
          takeDown(was);
        }
        // The look's note in the details, after why the file is alone (that is said first).
        if (alone.current?.parentElement === details) alone.current.after(note);
        else details.prepend(note);
        noted();
        scroll.append(root);
        // The note of the look this view is drawn in, for the status (D7: a poor look is never
        // "Matches the PDF").
        drawnIn.current = { look: shown, note: note.hidden ? null : note.textContent };
        tell.current();
        const m = (mounted.current = mountPages(root, said, {
          projectId,
          frame: shown?.frame,
          styles: shown?.styles,
          headingLook: shown?.look.headings,
          label: now.current.label,
          editable: now.current.editable,
          nonce: pageNonce(),
          marked: host,
          feed,
          path: path?.replace(/^\/+/, ''),
          bar,
        }));
        onScreen.current = { mounted: m, root, note, source };
        setDrawn(shown);
        const at = handle?.current;
        if (at) {
          at.read = (destination) => m.place(destination);
          at.held = () => m.held();
          at.land = (p, how) => (p ? m.land(p.anchor, p.head, how) : m.focus());
          at.stretch = () => m.stretch();
          at.select = (from, to) => m.select(from, to);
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
      watch = whenNoField(host, () => {
        watch = null;
        if (!gone) swap();
      });
    });
    return () => {
      gone = true;
      watch?.();
    };
  }, [source, said, shown, feed, projectId]);

  // The frame goes: the view on screen goes with it, and the page's bar (it may be in the toolbar).
  useEffect(
    () => () => {
      clear();
      parts.current?.shut();
      parts.current?.bar.remove();
    },
    [],
  );

  // The bars that stay on screen over the pages, and the room they cover (stuck.ts, G1-F28):
  // from when the first view is drawn, which makes the page's bar.
  const hasBar = drawn !== undefined;
  useEffect(() => {
    const host = frame.current;
    const bar = parts.current?.bar;
    return hasBar && host && bar ? keepStuck(host, bar) : undefined;
  }, [hasBar]);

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
