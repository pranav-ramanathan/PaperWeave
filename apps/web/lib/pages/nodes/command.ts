// Pages: a command that prints a short text, drawn as the text and opened into the command (P26;
// DESIGN 2.3 and 3.2). Citations and references (cite.ts, ref.ts) are two kinds; the third is any
// other inline command (rawcmd.ts: a paper's own macro, `\lstinline`, `\LaTeX`), which is a
// `raw_inline` atom of which this file draws only those the kind says (`draws`), the rest being
// drawn by whoever draws the type. Each is an inline atom whose text is what the build printed for
// it, or its key (a command: its LaTeX, as the page has always drawn it), where it has not.
//
// How it is drawn: one unbreakable run of text, in the paper's face, with no stretch of its own
// (the line's word spacing is not added to the space in "[1, 2]": TeX's line was not stretched
// there, and the breaker counts the atom as one box). The layout asks `width` for the size of that
// box, and it is measured from the very characters drawn, in a hidden copy of the galley, so that
// a line set on TeX's line ends is exactly as wide as TeX's.
//
// How it opens: Enter on it when selected, or a double click, puts its command in a small field
// where it sits (the same field as a formula's, mini-editor.ts). Leaving, by Enter, Tab, an arrow
// or a click elsewhere, puts the new command in place of the old as ONE contained command
// (`Bridge.atomCommand`, then `rewriteCommand`), only if it is still one citation or reference by
// itself and the text around it is read as before. It names the text it expects, so a co-author's
// concurrent change to the same command is refused and never overwritten. Either way the field
// stays open with the problem named, and what was typed is kept in it. Nothing is written while it
// is open.
//
// With a co-author (G1-F9), as a formula's field (math.ts): untouched, the open field follows their
// changes; typed in, their change is named, and a refused edit is held (held.ts) until the person
// chooses Use mine, Use theirs or Open in Source.
import { type Bridge, type Command, type CommandResult } from '@paperweave/bridge';
import { parse } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, Selection } from '@tiptap/pm/state';
import type { Decoration, EditorView, NodeView } from '@tiptap/pm/view';
import type * as Y from 'yjs';
import type { HeldEdits } from '../held';
import { faceClasses, type MacroFace } from '../macroface';
import { type Mini, miniEditor, type MiniExit } from '../mini-editor';
import { LOGO_CSS, logoNodes } from '../logo';
import type { CitationPieces } from '../printed';
import { NOTE_CSS, type NoteBox, openNote } from './footnote';

/** What an atom shows, and where that came from. */
export type Shown = {
  text: string;
  /** The font's shaped punctuation in the text made available to Find and screen readers. */
  printedText?: string;
  /** The run preserves each space, including adjacent spaces. */
  preserveSpaces?: boolean;
  /** `build`: printed by the build; `typeset`: set by the page as TeX sets it, from its LaTeX
   * alone (macro.ts: `\url`, `\textsuperscript`, ...); `key`: not yet, the key stands in;
   * `pending`: a citation not built yet, a neutral mark as wide as its print is likely to be, in
   * the text's colour (cite.ts); `unknown`: the build or the bibliography knows no such thing;
   * `quiet`: it prints nothing; `source`: not yet, its LaTeX stands in, drawn and measured as the
   * page draws LaTeX (a command only). */
  how: 'build' | 'typeset' | 'key' | 'pending' | 'unknown' | 'quiet' | 'source';
  /** For a screen reader: what it names. */
  says: string;
  /** A raw command that forwards to a citation. */
  citation?: boolean;
  /** The build set it in a fixed-pitch face: it is drawn in the galley's monospaced one. */
  mono?: boolean;
  /** It is raised and small, as a footnote's mark (G1-F8). */
  sup?: boolean;
  /** It is lowered and small (`\textsubscript`). */
  sub?: boolean;
  /**
   * A text it is as wide as, drawn in the middle of that width (a citation not built yet: as wide
   * as another the build printed, cite.ts).
   */
  room?: string;
  /**
   * How wide the build set it, in ems of its size (printed.ts `Run.em`, G1-F18); for one set by
   * the page in the typewriter face, as wide as the build sets those characters (rawcmd.ts).
   */
  em?: number;
  /** It is one of TeX's logos: drawn as the kernel sets it (logo.ts), spelled as `text`. */
  logo?: boolean;
  /**
   * The face the build set it in, read from its LaTeX (macroface.ts, G1-F27): absent where its
   * LaTeX says nothing of one; null where it says one the page cannot draw (a size, a family
   * named by `\fontfamily`), which is then drawn in the text's face and is not as the PDF has it.
   */
  face?: MacroFace | null;
};

/** Raised (a footnote's mark, `\textsuperscript`), lowered (`\textsubscript`), or on the line. */
type Lift = '' | 'sup' | 'sub';
const liftOf = (shown: Pick<Shown, 'sup' | 'sub'>): Lift =>
  shown.sup ? 'sup' : shown.sub ? 'sub' : '';
const boxEm = (shown: Shown) =>
  shown.how === 'build' || shown.how === 'typeset' ? shown.em : undefined;

/** One kind of atom: its node type and what it shows for its command. */
export type Kind = {
  type: 'cite' | 'ref' | 'raw_inline';
  noun: 'citation' | 'reference' | 'command' | 'footnote';
  /** What it shows for its command (`node`: the atom, where its place in the text matters). */
  shown(src: string, node?: PMNode): Shown;
  /**
   * Which nodes of the type this kind draws (the type is shared with whoever draws the others);
   * absent: all of them, and the kind owns the type.
   */
  draws?(node: PMNode): boolean;
  /** Whether `next` is one such command by itself, as the parser reads it. */
  accepts(next: string): boolean;
  /** What the field says it must be: "one citation or reference", "one command". */
  one: string;
  /**
   * It opens into its words where the parser reads them as running text, not into its LaTeX: a
   * footnote's note (P27, footnote.ts).
   */
  prose?: boolean;
};

export type AtomEnv = {
  /** The galley's root: the hidden copy that sizes the atoms goes in it. */
  root: HTMLElement;
  nonce: string;
  bridge: Bridge;
  /** A person who may change the paper. */
  editable(): boolean;
  /** Carry out a structural edit on the server; absent where nothing can be changed. */
  run?(command: Command): Promise<CommandResult>;
  say?(message: string): void;
  /** Where an edit that is refused is held until the person chooses (held.ts). */
  held?: HeldEdits;
  /** The width of one line of LaTeX as the page sets it (monospaced). */
  source(text: string): number;
  /** Changes when the faces do: every size measured before is stale. */
  version(): number;
  /** The command at this place changed size: the text block it is in is broken again. */
  resize(pos: number): void;
  /** The view's colum width, for the hidden copy. */
  colW: number;
  /**
   * The person's one undo history, for the keys of a field that is an editor (a note's). `stop`:
   * what is typed next is a step of its own, not one with what was typed just before.
   */
  undo?: { undo(): void; redo(): void; stop(): void };
};

export type Atoms = {
  /** The node views for the types this owns. */
  nodeViews: Record<
    string,
    (
      node: PMNode,
      view: EditorView,
      getPos: () => number | undefined,
      decos?: readonly Decoration[],
    ) => NodeView
  >;
  plugin: Plugin;
  /** The width of an atom as drawn, by node type, for the types this owns (`size`: its block's
   * text size over the body's, at which what is drawn in the text's size is measured). */
  widths: Record<string, (node: PMNode, size?: number, available?: number) => number>;
  /** The same for a type that is shared: undefined for a node of it that this does not draw. */
  sharedWidths: Record<
    string,
    (node: PMNode, size?: number, available?: number) => number | undefined
  >;
  /** The node views for a type that is shared: undefined for a node this does not draw. */
  sharedNodeViews: Record<
    string,
    (
      node: PMNode,
      view: EditorView,
      getPos: () => number | undefined,
      decos?: readonly Decoration[],
    ) => NodeView | undefined
  >;
  /** What an atom shows has changed (a build, the bibliography): draw them all again. */
  redraw(): void;
  /** Why an atom the build printed is not drawn as the PDF has it (its face, its width), or null. */
  notAsBuilt(node: PMNode): string | null;
  /** A face arrived: what was measured in its stand-in is measured again, and drawn again. */
  facesArrived(): void;
  destroy(): void;
};

const key = new PluginKey('pages-command-atoms');

/** Room the open field adds to its text, each side, and the field's least width. */
const PAD = 4;
const FIELD_MIN = 24;
/** The width a field is drawn at, least, over what follows where its line has less room. */
const FIELD_LEAST = 80;
/**
 * How far the PDF's width of a command's characters may be from their width in the face drawn
 * before the page says it is drawn otherwise (G1-F27): TeX's design sizes and the served faces
 * differ by a few hundredths (`\textsf{Ward}`, Computer Modern Sans at 11 pt, is 2% wider than
 * its 10 pt design scaled); another face or size is a tenth or more.
 */
export const FIT = 0.05;
export const MUTED = '#595959';
/**
 * The size, in ems, small capitals' lowercase letters are drawn at as capitals. In Computer
 * Modern's small capitals (cmcsc10, TFM widths) a lowercase letter is 0.818 as wide as the roman's
 * capital (a 0.613 against A 0.750, e 0.558 against E 0.681), and its capitals are 8% wider than
 * the roman's: `\textsc{Weave}` is then 2% narrower than the PDF's, and its box makes up the rest.
 * The browser's own small capitals are the capitals at 0.7, and were 15% narrower.
 */
const SMALL_CAPS = 0.82;
/** The marks that set the text in another face: inside them, the served small capitals are not. */
const FACE_MARKS = { textbf: 1, textit: 1, emph: 1, texttt: 1 };

/**
 * A command's characters as drawn in its face: as they are, but in small capitals, where each run
 * of lowercase letters is a span the style sheet draws as capitals at `SMALL_CAPS` (`pw-c-scl`).
 * The text is unchanged: it is what is read out, found and copied.
 */
export function lettersOf(text: string, face: readonly string[], logo = false): Node[] {
  const drawn = logo ? logoNodes(text) : null;
  if (drawn) return drawn;
  // In the served small capitals (`pw-c-csc`), the letters are drawn as they are: its lowercase
  // letters are the small capitals.
  if (!face.includes('pw-c-sc') || face.includes('pw-c-csc'))
    return [document.createTextNode(text)];
  const out: Node[] = [];
  for (const part of text.split(/(\p{Ll}+)/u)) {
    if (!part) continue;
    if (/^\p{Ll}/u.test(part)) {
      const span = document.createElement('span');
      span.className = 'pw-c-scl';
      span.textContent = part;
      out.push(span);
    } else out.push(document.createTextNode(part));
  }
  return out;
}

const CSS = `
.pw-c-probe{font:400 var(--pg-size)/var(--pg-line) var(--pages-font-body,var(--pw-font-serif)),serif;font-kerning:normal;text-indent:0}
.pw-c-probe em,.pw-c-probe i{font-style:italic}
.pw-c-probe strong{font-weight:700}
.pw-c-probe code{font-family:var(--pg-mono,var(--pw-font-mono),monospace)}
.pw-c{position:relative;white-space:nowrap;word-spacing:0!important;letter-spacing:0;text-indent:0}
.pw-c.pw-c-spaces{white-space:pre;tab-size:1}
/* What the build printed, in every face, unhinted (BOX-FIT): its advances are the face's own at
   every size. An atom is measured once, in the probe at the body's size: a box's fit is that
   width over the box's, and an atom in a block of another size is given that width times the
   sizes' ratio. A browser that hints a face (CI's headless shell hints fully) sets it at a whole
   pixel size and rounds each advance to a whole pixel, by a share that is not the same at every
   size, and neither holds: \\emph{stemness} was 57 px for its box's 56.13 at the body's 14.55 px,
   fitted by scaleX(0.9846), and in the abstract, at 13.33 px, 49 px, drawn 48.25 in a box of
   51.44; \\cite's [1] was 15 px at both sizes, and given 13.75 there. KaTeX's sans was 34 px for
   its 33.2 (G1-F27), CELLFORMER's small capitals 89 px for 90.16 (F27-SMALLCAPS). Unhinted, the
   same as the formulas (math.ts). Not LaTeX drawn in its stead, nor the field a command is
   typed in: they are measured as the text around them is, hinted where it is (view.ts).
   Unhinted, a face's ascent and descent are not whole pixels either, and an inline box of the
   line's height set by them sits up to a pixel off the line's own: each line with a \\ref or a
   footnote's mark was 1 px (0.74 pt) taller than TeX's (phd-student, pages-fidelity). So the
   characters take no height in the line (line-height 0, as a footnote's mark already has; their
   box and what is painted on it are the face's, not the line's), and a box keeps the line's
   height, hinted as the text is, around its letters (pw-c-fit). */
.pw-c:not(.pw-c-source,.pw-open,.pw-c-box),.pw-c-fit{text-rendering:geometricPrecision;line-height:0}
.pw-c-key,.pw-c-unknown{color:${MUTED}}
.pg-galley .pw-c.pw-c-mono{font-family:var(--pg-mono,var(--pw-font-mono),monospace);font-style:normal}
/* A footnote's mark, raised. No height of its own in the line (LINEMAP-FOOTNOTE): at the line's
   height and a smaller size, its box reached below the line's and made its row 1.5 pt taller. */
.pw-c.pw-c-sup{font-size:.7em;position:relative;top:-.45em;line-height:0}
/* \textsubscript: small, and lowered as TeX lowers a subscript of text. */
.pw-c.pw-c-sub{font-size:.7em;position:relative;top:.2em;line-height:0}
.pw-c.pw-c-box{display:inline-block;vertical-align:baseline}
.pw-c-fit{display:inline-block;transform-origin:0 50%}
/* The face the build set a command in (G1-F27): TeX's sans is Computer Modern's (KaTeX's copy of
   it), or the look's (--pg-sans: Helvetica beside Times). */
.pw-c.pw-c-sf{font-family:var(--pg-sans,"KaTeX_SansSerif"),sans-serif}
.pw-c.pw-c-tt{font-family:var(--pg-mono,var(--pw-font-mono),monospace)}
.pw-c.pw-c-sc{font-variant-caps:small-caps}
/* TeX's small capitals (cmcsc) are capitals cut for a smaller size: wider than the browser's,
   which scales the face's capitals to 70%: lowercase letters are drawn so (lettersOf). */
.pw-c-scl{font-size:${SMALL_CAPS}em;text-transform:uppercase}
/* Where the look serves them (Latin Modern's, --pg-caps: F27-SMALLCAPS), in TeX's small capitals
   themselves, whose lowercase letters are the small capitals: still small capitals to whoever
   reads the style, but none made by the browser (the face has no small-caps feature to use). */
.pw-c.pw-c-csc{font-family:var(--pg-caps),serif;font-synthesis:none}
.pw-c.pw-c-it{font-style:italic}
.pw-c.pw-c-sl{font-style:oblique}
.pw-c.pw-c-bf{font-weight:700}
/* Reading layout: the text wraps to the window, not to the PDF's lines. A command is one word as
   wide as it is drawn, never a box of the PDF's width that its letters wrap inside. */
.pg-root[data-reading] .pw-c.pw-c-box{width:auto!important;overflow-wrap:normal}
.pg-root[data-reading] .pw-c-fit{transform:none!important}
/* A citation not built yet: its mark in the text's colour, inline as a citation by its key was,
   in the middle of the room its print is likely to take, the room on either side as padding
   (show). In the reading layout, which wraps to the window, its mark alone. */
.pg-root[data-reading] .pw-c.pw-c-room{padding:0!important}
.pw-c-quiet{display:inline-block;width:0;overflow:visible}
.pw-c-quiet::before{content:'\\00b7';color:${MUTED};position:absolute;left:0}
/* On the sheets a citation that prints nothing (\\nocite) draws nothing, as the PDF: its dot is
   shown only while it is selected. */
.pg-root:not([data-reading]) .pw-c-quiet:not(.ProseMirror-selectednode)::before{content:none}
.pw-c.pw-open{display:inline-block;vertical-align:top;height:var(--pg-line)}
.pg-galley .pw-c.pw-open.ProseMirror-selectednode{outline:none}
.pw-c .pw-mini{box-sizing:border-box;display:block;margin:0;padding:0 ${PAD}px;border:0;border-radius:2px;resize:none;overflow:hidden;white-space:pre;text-indent:0;color:#14325c;background:#e8effa;box-shadow:0 0 0 1.5px #2f6fd0;font:400 var(--pg-size)/var(--pg-line) var(--pw-font-mono),monospace;font-style:normal;word-spacing:0;height:var(--pg-line)}
.pw-c.pw-held .pw-mini{background:#fdf0ef;box-shadow:0 0 0 1.5px #b3261e}
.pw-c-note{position:absolute;left:0;top:calc(100% + 3px);z-index:6;box-sizing:border-box;width:max-content;max-width:min(300px,var(--pw-c-room,300px));word-spacing:normal;letter-spacing:normal;overflow-wrap:anywhere;background:#fff;border:1px solid #c58b8b;border-radius:3px;padding:2px 6px;font:400 .8em/1.3 var(--pw-font-sans,system-ui),sans-serif;color:#8a1c1c;text-indent:0;white-space:normal}
`;

const CHANGED =
  'That text changed before the edit arrived. Your version is kept here: choose in the status line, or press Escape again to drop it.';

/**
 * Whether `next` is one atom of a kind `accept` takes, by itself, as the parser reads it. A
 * command that is alone in a block is read as a block of its own (`\method{}` is not a text
 * block), so with `inText` it is read between two words, as it stands in a paragraph.
 */
export function oneAtom(
  next: string,
  accept: (type: string | undefined) => boolean,
  inText = false,
): boolean {
  if (next !== next.trim() || !next) return false;
  const [before, after] = inText ? ['xx ', ' yy'] : ['', ''];
  const blocks = parse(before + next + after).blocks.filter((b) => b.body.kind !== 'ws');
  if (blocks.length !== 1) return false;
  const body = blocks[0].body;
  if (body.kind !== 'para') return false;
  const pieces = body.pieces.filter((p) => p.k !== 'ws');
  const atoms = pieces.filter((p) => p.k === 'atom');
  return (
    atoms.length === 1 &&
    pieces.every((p) => p === atoms[0] || (inText && p.k === 'text')) &&
    accept(atoms[0].type) &&
    atoms[0].s === before.length &&
    atoms[0].e === before.length + next.length
  );
}

/** Whether `next` is one citation or reference by itself, as the parser reads it. */
export const oneCommand = (next: string) =>
  oneAtom(next, (type) => type === 'cite' || type === 'ref');

type OpenState = {
  mini: Mini;
  /** Room reserved by a fitted command in the sheet's running text. */
  room?: number;
  /** The command as it was when opened: what the edit must find. */
  base: string;
  note: HTMLElement;
  problem: string | null;
  changed: boolean;
  busy: boolean;
  /** Leaving was refused: Escape again drops what was typed. */
  refused: boolean;
  /** The last refusal was a conflict: a co-author changed the same text first. */
  conflict: boolean;
  /** Where the command's text was when it was opened, for a held edit (held.ts). */
  from: Y.RelativePosition | null;
  to: Y.RelativePosition | null;
};

export function createAtoms(env: AtomEnv, kinds: readonly Kind[]): Atoms {
  const style = document.createElement('style');
  style.nonce = env.nonce;
  style.textContent = CSS + NOTE_CSS + LOGO_CSS;
  document.head.append(style);

  const probe = document.createElement('div');
  probe.className = 'pg-probe pw-c-probe';
  probe.setAttribute('aria-hidden', 'true');
  probe.style.width = `${env.colW}px`;
  env.root.append(probe);

  /**
   * Whether the look serves its small capitals (styles.ts `--pg-caps`, set on the root before the
   * view's features are made): then a command in upright small capitals, in no mark that changes
   * the face around it, is drawn in them (macroface.ts `faceClasses`, F27-SMALLCAPS).
   */
  const caps = !!env.root.style.getPropertyValue('--pg-caps').trim();
  const classesOf = (face: MacroFace | null | undefined, marks: readonly string[]) =>
    faceClasses(face, caps && !marks.some((m) => m in FACE_MARKS));

  /** The kinds of each type: one that owns it, or several that each draw some of its nodes. */
  const byType = new Map<string, Kind[]>();
  for (const k of kinds) byType.set(k.type, [...(byType.get(k.type) ?? []), k]);
  const live = new Set<AtomView>();
  const byDom = new WeakMap<Node, AtomView>();
  /** The command that is open (one at a time: opening another leaves the first). */
  let current: AtomView | null = null;

  // ---- sizes ---------------------------------------------------------------------------------
  const sizes = new Map<string, number>();
  let sizesFor = -1;
  /**
   * The width of `text` as drawn, in the faces of the marks it is under; with `em`, of a box that
   * many ems wide, as one the build said the width of is drawn.
   */
  const measure = (
    text: string,
    marks: readonly string[],
    shown: Pick<Shown, 'mono' | 'sup' | 'sub' | 'logo' | 'preserveSpaces'> = {},
    face: readonly string[] = [],
    em?: number,
  ) => {
    const { mono, logo, preserveSpaces } = shown;
    const lift = liftOf(shown);
    const v = env.version();
    if (v !== sizesFor) {
      sizes.clear();
      sizesFor = v;
    }
    const k = `${marks.join(',')}${mono ? ',mono' : ''}${lift ? `,${lift}` : ''}${em === undefined ? '' : `,${em}em`}${face.length ? `,${face.join(',')}` : ''}${logo ? ',logo' : ''}${preserveSpaces ? ',spaces' : ''}|${text}`;
    let n = sizes.get(k);
    if (n === undefined) {
      const holder = document.createElement('span');
      holder.className = lift ? `pw-c pw-c-${lift}` : 'pw-c';
      holder.classList.add(...face);
      if (preserveSpaces) holder.classList.add('pw-c-spaces');
      holder.replaceChildren(...lettersOf(text, face, logo));
      if (em !== undefined) {
        holder.classList.add('pw-c-box');
        holder.style.width = `${em}em`;
      }
      let top: HTMLElement = holder;
      if (mono) {
        const wrap = document.createElement('code');
        wrap.append(top);
        top = wrap;
      }
      for (const m of marks) {
        const wrap = document.createElement(
          m === 'textbf' ? 'strong' : m === 'texttt' ? 'code' : 'em',
        );
        wrap.append(top);
        top = wrap;
      }
      probe.append(top);
      n = holder.getBoundingClientRect().width;
      top.remove();
      sizes.set(k, n);
      if (sizes.size > 2000) sizes.delete(sizes.keys().next().value!);
    }
    return n;
  };
  const marksOf = (node: PMNode) => node.marks.map((m) => m.type.name);
  /**
   * A command drawn at the width the build set it (G1-F18): one box that wide, which nothing
   * breaks, its characters drawn across it (`fit`: how much wider than they are in the face
   * drawn). Null where the build did not say, or said a width these characters cannot be drawn
   * at (half again as wide, or less than two thirds): they are then as wide as they are.
   */
  const boxOf = (shown: Shown, marks: readonly string[]) => {
    const em = boxEm(shown);
    if (em === undefined) return null;
    const face = classesOf(shown.face, marks);
    const natural = measure(shown.text, marks, shown, face);
    const width = measure(shown.text, marks, shown, face, em);
    const fit = width / natural;
    return natural > 0 && fit > 2 / 3 && fit < 1.5 ? { em, width, fit } : null;
  };
  const isCitation = (kind: Kind, shown: Shown) => kind.noun === 'citation' || shown.citation;
  const layout = new WeakMap<PMNode, { size: number; available: number }>();
  const layoutFor = (node: PMNode) => layout.get(node) ?? { size: 1, available: env.colW };
  const moved = new Set<PMNode>();
  const rememberLayout = (node: PMNode, size: number, available: number) => {
    const was = layout.get(node);
    if (was?.size === size && was.available === available) return;
    layout.set(node, { size, available });
    if (!live.size) return;
    // An unchanged atom can keep its node view when its containing block changes width.
    if (!moved.size)
      queueMicrotask(() => {
        for (const a of live) if (moved.has(a.node) && !a.open && !a.noteBox) a.refit();
        moved.clear();
      });
    moved.add(node);
  };
  const inColumn = (
    kind: Kind,
    shown: Shown,
    marks: readonly string[],
    { size, available }: ReturnType<typeof layoutFor>,
  ): Shown => {
    if (!isCitation(kind, shown)) return shown;
    if (shown.how === 'build') {
      const natural =
        boxOf(shown, marks)?.width ??
        measure(shown.text, marks, shown, classesOf(shown.face, marks));
      // A citation is one editable box even when TeX broke it across rows.
      if (size * natural >= available)
        return { ...shown, text: '…', printedText: shown.printedText ?? shown.text, em: undefined };
    }
    if (shown.room !== undefined && size * measure(shown.room, marks) >= available)
      return { ...shown, room: undefined };
    return shown;
  };
  /** The placeholder's full width at body size and the padding on each side in ems. */
  const pendingRoom = (shown: Shown, marks: readonly string[]) => {
    if (shown.room === undefined) return null;
    const mark = measure(shown.text, marks);
    const fontSize = parseFloat(getComputedStyle(probe).fontSize);
    if (!(fontSize > 0)) return { width: mark, padding: 0 };
    // The mark can be wider than the sample ("[…]" and "[1]"). Keep the whole mark, and add
    // padding only where the sample is wider. The breaker reserves that same full width.
    const side = Math.max(0, (measure(shown.room, marks) - mark) / 2);
    return { width: mark + 2 * side, padding: side / fontSize };
  };
  /** The transform that fits a box's letters to it: none within 0.2%. */
  const fitOf = (fit: number) => (Math.abs(fit - 1) > 0.002 ? `scaleX(${fit.toFixed(4)})` : '');
  const fieldWidth = (draft: string) =>
    Math.min(env.colW, Math.max(FIELD_MIN, Math.ceil(env.source(draft || ' ')) + 2 * PAD + 2));
  /** The kind that draws this node, if one does. */
  const kindOf = (node: PMNode) => {
    return byType.get(node.type.name)?.find((k) => !k.draws || k.draws(node));
  };
  const width = (node: PMNode, size?: number, available?: number) => {
    const kind = kindOf(node);
    if (!kind) return undefined;
    const original = kind.shown(node.attrs.src, node);
    const was = layoutFor(node);
    const at = { size: size ?? was.size, available: available ?? was.available };
    if (available !== undefined && isCitation(kind, original))
      rememberLayout(node, at.size, available);
    if (current && current.node === node && current.open)
      return current.widthWhileOpen(current.open.mini.value());
    const marks = marksOf(node);
    const shown = inColumn(kind, original, marks, at);
    // The LaTeX of a command, as the page draws LaTeX: in the width the layout has always had.
    if (shown.how === 'source') return env.source(shown.text);
    if (shown.how === 'quiet') return 0;
    // Drawn in its block's size (the abstract's, smaller), and measured in the body's.
    const box = boxOf(shown, marks);
    if (box) return at.size * box.width;
    const room = pendingRoom(shown, marks);
    if (room) return at.size * room.width;
    const face = classesOf(shown.face, marks);
    return at.size * measure(shown.text, marks, shown, face);
  };
  /**
   * Why an atom the build printed is not drawn as the PDF has it (G1-F27), or null: a face its
   * LaTeX names that the page cannot draw, or characters that are not as wide in the face drawn
   * as the PDF set them (by more than `FIT`: another face or size, as small capitals drawn in
   * roman were 20% narrower than the PDF's). Only for an atom the build printed: one drawn by
   * its key or its LaTeX is said so by its feature.
   */
  const notAsBuilt = (node: PMNode): string | null => {
    const kind = kindOf(node);
    if (!kind) return null;
    if (current && current.node === node && current.open) return null;
    const shown = kind.shown(node.attrs.src, node);
    if (shown.how !== 'build') return null;
    const marks = marksOf(node);
    if (inColumn(kind, shown, marks, layoutFor(node)) !== shown)
      return `${node.attrs.src} is too wide to draw as one citation`;
    const box = boxOf(shown, marks);
    if (shown.face === null || (box && Math.abs(box.fit - 1) > FIT))
      return `${node.attrs.src} is drawn in another face or size than in the PDF`;
    return null;
  };

  // ---- the node view -------------------------------------------------------------------------
  class AtomView implements NodeView {
    dom: HTMLElement;
    node: PMNode;
    open: OpenState | null = null;
    /** Its note, open for typing (a footnote's, P27). */
    noteBox: NoteBox | null = null;
    private dead = false;
    private readonly view: EditorView;
    private readonly getPos: () => number | undefined;
    private readonly kind: Kind;
    private citationTail?: CitationPieces;

    constructor(
      node: PMNode,
      view: EditorView,
      getPos: () => number | undefined,
      decos?: readonly Decoration[],
    ) {
      this.view = view;
      this.getPos = getPos;
      this.node = node;
      this.kind = kindOf(node)!;
      this.citationTail = decos?.find((d) => d.spec.citationTail)?.spec.citationTail;
      this.dom = document.createElement('span');
      byDom.set(this.dom, this);
      live.add(this);
      this.show();
    }

    /** What the line counts of the open atom: never more than the room it was laid out with. */
    widthWhileOpen(draft: string) {
      return Math.min(fieldWidth(draft), this.roomWhileOpen() ?? Infinity);
    }

    private roomWhileOpen() {
      const tail = this.citationTail;
      return tail
        ? layoutFor(this.node).size * measure(tail.tail, marksOf(this.node))
        : this.open?.room;
    }

    /**
     * The field's width. The sheet holds its line ends while it is open, so the line is counted
     * at `widthWhileOpen`: a field wider than that would wrap the line onto a row nothing counts,
     * over the paragraph below. Where the room is less than a field can be used in, the field
     * stands over what follows, in the room the atom keeps in the line, and inside the column.
     */
    private fitField(draft: string) {
      const o = this.open;
      if (!o) return;
      const room = this.roomWhileOpen();
      const col = this.dom.isConnected
        ? (this.dom.closest('.pg-b') ?? env.root).getBoundingClientRect().right -
          this.dom.getBoundingClientRect().left
        : Infinity;
      const field = Math.max(
        this.widthWhileOpen(draft),
        Math.min(fieldWidth(draft), FIELD_LEAST, Math.floor(col)),
      );
      o.mini.dom.style.width = `${field}px`;
      this.dom.style.width = room !== undefined && field > room ? `${room}px` : '';
    }

    private drawn(shown: Shown, marks: readonly string[]) {
      const tail = this.citationTail;
      if (tail && shown.how === 'build' && shown.text === tail.text)
        return { ...shown, text: tail.tail, printedText: tail.text, em: undefined };
      return inColumn(this.kind, shown, marks, layoutFor(this.node));
    }

    private classes(classes: string) {
      const outside = this.dom.className
        .split(/\s+/)
        .filter((name) => name && !name.startsWith('pw-'));
      this.dom.className = [...outside, classes].join(' ');
    }

    /** Refit a box or recalculate placeholder padding when its face arrives. */
    refit() {
      const original = this.kind.shown(this.node.attrs.src, this.node);
      const marks = marksOf(this.node);
      const shown = this.drawn(original, marks);
      if (
        original.room !== undefined ||
        (isCitation(this.kind, shown) && shown.text !== this.dom.textContent)
      ) {
        this.show();
        return;
      }
      if (boxEm(shown) === undefined) return;
      const box = boxOf(shown, marks);
      const fit = this.dom.querySelector<HTMLElement>(':scope > .pw-c-fit');
      if (!box || !fit) {
        if (!box !== !fit) this.show();
        return;
      }
      if (fit.style.transform !== fitOf(box.fit)) this.show();
    }

    /** The atom drawn: what the build printed, or its key. */
    show() {
      const src: string = this.node.attrs.src;
      const marks = marksOf(this.node);
      const shown = this.drawn(this.kind.shown(src, this.node), marks);
      const dom = this.dom;
      // Its LaTeX stands in as every raw atom has been drawn: by the galley's atom style.
      this.classes(
        shown.how === 'source'
          ? `pw-atom pw-${this.kind.type} pw-c pw-c-source`
          : `pw-c pw-${this.kind.type} pw-c-${shown.how}${shown.mono ? ' pw-c-mono' : ''}${liftOf(shown) ? ` pw-c-${liftOf(shown)}` : ''}`,
      );
      const face = classesOf(shown.face, marks);
      if (shown.how === 'build' || shown.how === 'typeset') dom.classList.add(...face);
      if (shown.preserveSpaces) dom.classList.add('pw-c-spaces');
      // At the width the build set it, where it said (G1-F18): one box, its characters across it.
      const box = boxOf(shown, marks);
      // A citation not built yet: its mark in the middle of the room its print is likely to take.
      const room = pendingRoom(shown, marks);
      dom.style.width = box ? `${box.em}em` : '';
      dom.style.paddingLeft = dom.style.paddingRight = room?.padding ? `${room.padding}em` : '';
      if (room) {
        dom.classList.add('pw-c-room');
        dom.replaceChildren(shown.text);
      } else if (box) {
        dom.classList.add('pw-c-box');
        const fit = document.createElement('span');
        fit.className = 'pw-c-fit';
        fit.replaceChildren(...lettersOf(shown.text, face, shown.logo));
        fit.style.transform = fitOf(box.fit);
        dom.replaceChildren(fit);
      } else dom.replaceChildren(...lettersOf(shown.text, face, shown.logo));
      dom.title = src;
      if (shown.how === 'source') {
        dom.removeAttribute('role');
        dom.removeAttribute('aria-label');
        return;
      }
      dom.setAttribute('role', 'group');
      dom.setAttribute(
        'aria-label',
        shown.how === 'build' || shown.how === 'typeset'
          ? `${this.kind.noun} ${shown.printedText ?? shown.text}: ${shown.says}`
          : shown.how === 'pending'
            ? `${this.kind.noun}, not built yet: ${shown.says}`
            : shown.how === 'quiet'
              ? `${this.kind.noun}, not printed: ${shown.says}`
              : `${this.kind.noun} ${shown.says}`,
      );
    }

    update(node: PMNode, decos?: readonly Decoration[]) {
      if (node.type !== this.node.type || (this.kind.draws && !this.kind.draws(node))) return false;
      const was = this.node;
      this.node = node;
      const previousTail = this.citationTail;
      this.citationTail = decos?.find((d) => d.spec.citationTail)?.spec.citationTail;
      const splitChanged =
        previousTail?.text !== this.citationTail?.text ||
        previousTail?.tail !== this.citationTail?.tail;
      const o = this.open;
      const src: string = node.attrs.src;
      if (o) {
        // A co-author changed this very command while it is open (not this person's own edit on
        // its way in, while leaving).
        if (src !== was.attrs.src && src !== o.base && !o.busy) {
          if (o.mini.value() === o.base || o.mini.value() === src) {
            // Nothing typed here (or what they wrote is what was typed): the field follows them.
            o.base = src;
            o.mini.set(src);
            this.fitField(src);
          } else {
            // Typed here: nothing typed is touched, and leaving will find the text changed and
            // refuse to overwrite it.
            o.changed = true;
            this.say(
              `${o.refused ? 'Not saved. ' : ''}This was changed by someone else while it was open, to ${src}. What you type is not applied over it.`,
            );
          }
        }
        // The layout was made for the node that was; ask for it again for this one.
        if (splitChanged) this.fitField(o.mini.value());
        if (was !== node || splitChanged) this.later(() => this.size());
      } else if (this.noteBox) {
        // Its note is open: what is written in it now is drawn there (each key typed in it comes
        // back so, and is drawn already; an undo or a co-author's change is not). The mark is
        // drawn again when the note closes: drawing it now would take the box out of the page.
        if (node.attrs.src !== was.attrs.src)
          this.later(() => {
            if (this.noteBox && !this.noteBox.sync()) this.closeNote('blur');
          });
      } else if (!node.sameMarkup(was) || splitChanged) this.show();
      return true;
    }

    selectNode() {
      this.dom.classList.add('ProseMirror-selectednode');
    }
    deselectNode() {
      this.dom.classList.remove('ProseMirror-selectednode');
    }
    stopEvent(event: Event) {
      return (
        (!!this.open || !!this.noteBox) &&
        event.target instanceof Node &&
        this.dom.contains(event.target)
      );
    }
    ignoreMutation() {
      return true;
    }
    destroy() {
      // A field going with something typed in it that is not in the paper: kept in memory.
      const o = this.open;
      if (o && o.mini.value() !== o.base)
        this.hold(o, o.mini.value(), o.changed || o.conflict, false);
      this.dead = true;
      live.delete(this);
      if (current === this) current = null;
      this.open?.mini.destroy();
      this.noteBox?.destroy();
    }

    private later(f: () => void) {
      queueMicrotask(() => !this.dead && f());
    }
    /** Tell the view this atom's size changed. */
    private size() {
      const pos = this.getPos();
      if (pos !== undefined && !this.view.isDestroyed) env.resize(pos);
    }

    private say(text: string) {
      const o = this.open;
      if (!o) return;
      o.problem = text;
      o.note.textContent = text;
      o.note.hidden = !text;
      this.dom.classList.toggle('pw-held', o.refused);
      if (text && this.dom.isConnected) {
        // Inside the column: no wider than it, and moved left to end inside it.
        const col = (this.dom.closest('.pg-b') ?? env.root).getBoundingClientRect();
        o.note.style.left = '0px';
        o.note.style.setProperty('--pw-c-room', `${Math.floor(col.width)}px`);
        const over = o.note.getBoundingClientRect().right - col.right;
        const room = this.dom.getBoundingClientRect().left - col.left;
        if (over > 0) o.note.style.left = `${-Math.min(over, room)}px`;
      }
      this.later(() => this.size());
    }

    /** Hold a refused (or orphaned) edit until the person chooses (held.ts). */
    private hold(o: OpenState, draft: string, conflict: boolean, shown: boolean) {
      if (!env.held) return;
      const pos = this.getPos();
      const at =
        shown && pos !== undefined ? env.bridge.atomCommand(this.view.state, pos, draft) : null;
      env.held.hold(
        this,
        { what: this.kind.noun, draft, conflict, from: at?.from ?? o.from, to: at?.to ?? o.to },
        shown ? { mine: () => this.useMine(), theirs: () => this.close('blur') } : null,
      );
    }

    /** Use mine: what was typed goes in over what is there now. */
    private useMine() {
      const o = this.open;
      if (!o || o.busy) return;
      o.base = this.node.attrs.src;
      o.changed = false;
      o.refused = false;
      this.say('');
      void this.leave('blur');
    }

    /** Open into the command, with the caret at one end. */
    openAt(at: 'start' | 'end') {
      if (this.open || this.noteBox || this.dead) return;
      const pos = this.getPos();
      if (pos === undefined) return;
      if (current && current !== this) void current.leave('blur');
      if (this.kind.prose && this.openNote(at, pos)) return;
      const base: string = this.node.attrs.src;
      const can = env.editable() && !!env.run;
      const mini = miniEditor({
        label: `LaTeX of ${this.kind.noun}`,
        value: base,
        multiline: false,
        readOnly: !can,
        onInput: () => this.typed(),
        onExit: (how) => void this.leave(how),
      });
      const note = document.createElement('div');
      note.className = 'pw-c-note';
      note.setAttribute('role', 'status');
      note.hidden = true;
      const place = env.bridge.atomCommand(this.view.state, pos, base);
      // A pinned paragraph (`.pg-set`) holds TeX's line ends while the field is open, so keep
      // its commands (and fitted monospace boxes) in their printed room to avoid an uncounted wrap
      // over the paragraph below. An unpinned paragraph rebreaks freely, so its field widens as typed.
      const pinned = Boolean(this.dom.closest?.('.pg-set'));
      const monoBox =
        this.dom.classList.contains('pw-c-box') && this.dom.classList.contains('pw-c-mono');
      const fitted =
        !env.root.hasAttribute('data-reading') && (pinned || monoBox)
          ? parseFloat(getComputedStyle(this.dom).width) || this.dom.getBoundingClientRect().width
          : 0;
      this.open = {
        mini,
        room: fitted > 0 ? fitted : undefined,
        base,
        note,
        problem: null,
        changed: false,
        busy: false,
        refused: false,
        conflict: false,
        from: place?.from ?? null,
        to: place?.to ?? null,
      };
      current = byDom.get(this.dom) ?? null;
      const dom = this.dom;
      this.classes(`pw-c pw-${this.kind.type} pw-open`);
      dom.style.width = '';
      // (A placeholder's room around its mark is not the field's.)
      dom.style.paddingLeft = dom.style.paddingRight = '';
      dom.replaceChildren(mini.dom, note);
      dom.removeAttribute('role');
      dom.removeAttribute('aria-label');
      dom.removeAttribute('title');
      this.fitField(base);
      // The selection is the atom itself, so that the editor knows where the caret is.
      if (!(
        this.view.state.selection instanceof NodeSelection && this.view.state.selection.from === pos
      ))
        this.view.dispatch(
          this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, pos)),
        );
      env.say?.(`Editing LaTeX of ${this.kind.noun}.`);
      this.size();
      mini.focus(at);
    }

    private typed() {
      const o = this.open;
      if (!o) return;
      // Typing again after a refusal: the refusal was about the text it was.
      o.refused = false;
      this.dom.classList.remove('pw-held');
      if (o.problem !== null && !o.changed) this.say('');
      this.fitField(o.mini.value());
      this.size();
    }

    /**
     * Open into its note (P27), with the caret at one end: false where it has none (its words are
     * not running text), and it opens into its LaTeX as before.
     */
    private openNote(at: 'start' | 'end', pos: number): boolean {
      const shown = this.kind.shown(this.node.attrs.src, this.node);
      const box = openNote({
        bridge: env.bridge,
        view: this.view,
        getPos: this.getPos,
        mark: shown.text,
        editable: env.editable,
        say: env.say,
        undo: env.undo,
        onExit: (how) => this.closeNote(how),
      });
      if (!box) return false;
      // What is typed in the note is an undo step of its own: not one with what was typed in the
      // text just before, nor with what is done after it closes (a mark deleted at once).
      env.undo?.stop();
      this.noteBox = box;
      current = byDom.get(this.dom) ?? null;
      this.dom.classList.add('pw-fn-open');
      // Its LaTeX is no tooltip over the words being typed (drawn again on closing).
      this.dom.removeAttribute('title');
      this.dom.append(box.dom);
      box.place();
      // The selection is the mark itself, so that the editor knows where the caret is.
      if (!(
        this.view.state.selection instanceof NodeSelection && this.view.state.selection.from === pos
      ))
        this.view.dispatch(
          this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, pos)),
        );
      env.say?.(
        `Editing footnote ${shown.text}. Escape, Enter or an arrow past its end goes back to the text.`,
      );
      box.focus(at);
      return true;
    }

    /** Close the note: the mark is drawn again, and the caret goes beside it (`how`). */
    private closeNote(how: MiniExit) {
      const box = this.noteBox;
      if (!box) return;
      this.noteBox = null;
      if (current === this) current = null;
      box.destroy();
      env.undo?.stop();
      this.dom.classList.remove('pw-fn-open');
      this.show();
      this.size();
      this.caretBeside(how);
    }

    /** Leave: put what was typed in place of the command (if it changed), then draw it again. */
    async leave(how: MiniExit) {
      if (this.noteBox) return this.closeNote(how);
      const o = this.open;
      if (!o || o.busy || this.dead) return;
      const next = o.mini.value();
      // A second Escape after a refusal drops what was typed.
      const dropping = how === 'escape' && o.refused;
      if (next !== o.base && !dropping) {
        o.busy = true;
        const problem = await this.commit(o, next);
        o.busy = false;
        if (this.dead) return;
        if (problem) {
          o.refused = true;
          o.conflict = problem === CHANGED;
          this.hold(o, next, o.conflict, true);
          o.mini.stay();
          this.say(`Not saved. ${problem}`);
          if (how !== 'blur') o.mini.focus('end');
          return;
        }
      }
      this.close(how);
    }

    /** The new command, put in place; null when it was made, else what is wrong, in words. */
    private async commit(o: OpenState, next: string): Promise<string | null> {
      if (!env.editable() || !env.run) return null;
      const pos = this.getPos();
      if (pos === undefined) return `This ${this.kind.noun} is not in the text any more.`;
      // The text under it changed since it was opened: the command would name the new text as its
      // own and overwrite it. Not that.
      if (this.node.attrs.src !== o.base) return CHANGED;
      if (!this.kind.accepts(next))
        return `This is not ${this.kind.one} by itself: a brace that does not close, or other text with it. Fix it here, or edit it in the source.`;
      const c = env.bridge.atomCommand(this.view.state, pos, next);
      if (!c) return `This ${this.kind.noun} cannot be edited here. Edit it in the source.`;
      const made = env.bridge.rewriteCommand(c, next);
      if (made === 'conflict') return CHANGED;
      if (made === 'spills')
        return 'This would change how the text around it is read. Edit it in the source.';
      try {
        const result = await env.run(made);
        return result === 'conflict' ? CHANGED : null;
      } catch {
        return 'That edit could not be made. Check the connection and try again.';
      }
    }

    private close(how: MiniExit) {
      const o = this.open;
      if (!o) return;
      // Rebreaking can replace this node view without changing the document or its positions.
      const pos = this.getPos();
      const { doc } = this.view.state;
      env.held?.release(this);
      o.mini.destroy();
      this.open = null;
      if (current === this) current = null;
      this.show();
      this.size();
      this.caretBeside(how, this.view.state.doc === doc ? pos : undefined);
    }

    /** The caret beside the atom, on the side it was left by, and the keyboard back to the text. */
    private caretBeside(how: MiniExit, pos = this.getPos()) {
      if (pos === undefined || this.view.isDestroyed) return;
      const { doc } = this.view.state;
      if (how === 'blur') return;
      // The caret goes beside the atom, on the side it left by, and the keyboard back to the text.
      const side = how === 'before' ? pos : pos + this.node.nodeSize;
      const sel = Selection.near(
        doc.resolve(Math.min(side, doc.content.size)),
        how === 'before' ? -1 : 1,
      );
      this.view.focus();
      this.view.dispatch(this.view.state.tr.setSelection(sel).scrollIntoView());
    }
  }

  // ---- the plugin: how an atom is opened -----------------------------------------------------
  const mine = (node: PMNode) => !!kindOf(node);
  const plugin = new Plugin({
    key,
    props: {
      handleKeyDown(view, event) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || view.composing)
          return false;
        if (event.key !== 'Enter') return false;
        const sel = view.state.selection;
        if (!(sel instanceof NodeSelection) || !mine(sel.node)) return false;
        const av = byDom.get(view.nodeDOM(sel.from) as Node);
        if (!av) return false;
        event.preventDefault();
        av.openAt('end');
        return true;
      },
      handleDoubleClickOn(view, _pos, node, nodePos, event) {
        if (!mine(node) || event.button !== 0) return false;
        const av = byDom.get(view.nodeDOM(nodePos) as Node);
        if (!av || av.open) return false;
        av.openAt('end');
        return true;
      },
    },
  });

  /**
   * A face of the page has arrived (BOX-FIT). A box's fit is measured when it is drawn, and a face
   * nothing has drawn in yet is not loaded: the served italic and bold, `font-display: block`,
   * are asked for when the first atom in them is drawn, and that atom is measured in the face's
   * stand-in. On CI (no Latin Modern of the machine's) `\emph{stemness}` was measured 59.66 px for
   * its box of 56.13, fitted by scaleX(0.9408), and kept that fit once the italic was in: drawn
   * 52.76 px in the body and 48.39 in the abstract. (Where the machine has Latin Modern, it stands
   * in with nearly the served one's widths.) The view lays the text out again for such a face
   * (view.ts `fontsChanged`), but an atom is drawn once: here what was measured is measured again,
   * and each box whose fit has changed is drawn again.
   */
  const arrived = () => {
    sizes.clear();
    for (const a of live) if (!a.open && !a.noteBox) a.refit();
  };
  document.fonts?.addEventListener('loadingdone', arrived);

  const owned = kinds.filter((k) => !k.draws);
  // One shared node view and width for each type, whichever of its kinds draws the node.
  const shared = [...new Set(kinds.filter((k) => k.draws).map((k) => k.type))];
  return {
    nodeViews: Object.fromEntries(
      owned.map((k) => [
        k.type,
        (node, view, getPos, decos) => new AtomView(node, view, getPos, decos),
      ]),
    ),
    sharedNodeViews: Object.fromEntries(
      shared.map((type) => [
        type,
        (
          node: PMNode,
          view: EditorView,
          getPos: () => number | undefined,
          decos?: readonly Decoration[],
        ) => (kindOf(node) ? new AtomView(node, view, getPos, decos) : undefined),
      ]),
    ),
    plugin,
    widths: Object.fromEntries(
      owned.map((k) => [
        k.type,
        (node: PMNode, size?: number, available?: number) => width(node, size, available) ?? 0,
      ]),
    ),
    sharedWidths: Object.fromEntries(shared.map((type) => [type, width])),
    redraw() {
      for (const a of live) if (!a.open && !a.noteBox) a.show();
    },
    notAsBuilt,
    facesArrived() {
      sizes.clear();
      for (const a of live) if (!a.open && !a.noteBox) a.show();
    },
    destroy() {
      document.fonts?.removeEventListener('loadingdone', arrived);
      for (const a of [...live]) a.destroy();
      style.remove();
      probe.remove();
    },
  };
}
