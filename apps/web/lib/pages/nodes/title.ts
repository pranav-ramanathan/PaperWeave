// Pages: the title block (P20; DESIGN 3.2, "Title block"). The block `\maketitle` prints (or ICML's
// `\twocolumn[…]`) is a hard block (hardview.ts): its picture is the rectangle of the last good
// build. What this adds:
//
// - **Its fields, read.** The title, the authors and the keywords are the parser's (P20a): each
//   `\title`, `\author` and `\keywords` written in the preamble, alone on its line before the
//   block, or in the block itself (`frontOf`). Where the parser read a field's words as running
//   text, it has words; a field in a class's own markup (`\IEEEauthorblockN`, `\thanks`) is one
//   raw piece, and has none.
// - **Matched to what page 1 prints.** The PDF's lines in the block's rectangle are read (biblist.ts
//   `linesOf`), and each field with words is looked for, in order, as lines whose letters and
//   digits are its own (`matchFront`): the class may print it in capitals, and the keywords after
//   a label of the class's ("Key words and phrases."). Where the title is found, the block is
//   drawn in place: each field found is set over the lines it was printed on, on their baseline,
//   in their size, centred where they are, in capitals where they were, as an editor of its own
//   (footnote.ts `partEditor`): a click puts the caret there, and each key is a splice of the
//   field's bytes inside its braces and nothing else (the bridge's `titlePart`). Where the title
//   is not found (a macro in it, a class that prints something else), the block is its picture,
//   and it opens as the title's LaTeX.
// - **Reflowed.** A field that gains a line makes the block that much taller at once, and what is
//   below it in the block (the fields after it, and the rest of the picture, copied lower) moves
//   down with it; the body after the block moves with the block. One that loses a line keeps its
//   room until the next build, as a caption does.
// - **Markup opens as its LaTeX in place.** An author the parser left as one raw piece, alone
//   between the fields drawn as words, is the part of the picture between them: a click there (or
//   Enter on it) opens its LaTeX over it, from its `\author` to its closing brace, and nothing
//   else of the file.
//
// The title is the page's first heading; each field is a text box named by what it is.
import type { Bridge, Model, Note } from '@paperweave/bridge';
import type { Field } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView, NodeViewConstructor } from '@tiptap/pm/view';
import { lineText, type PrintedLine, type PrintedRun } from '../biblist';
import type { MiniExit } from '../mini-editor';
import { type PartEditor, partEditor } from './footnote';

// ---- the fields --------------------------------------------------------------------------------

/** A title, author or keywords command that the title block prints (P20a's `Field`, placed). */
export type FrontField = {
  /** The visual document's block that holds it, by index, and its place in that block's `front`. */
  index: number;
  field: number;
  name: Field['name'];
  /** The command, from its backslash to its last brace, at offsets of the block's own text. */
  s: number;
  e: number;
  source: string;
  /** Its words as shown, where the parser read them as words; null: one raw piece. */
  words: string | null;
};

/** The letters and digits of a text, in one spelling: what the PDF and the source both have. */
export const lettersOf = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();

/** A line break of a title (`\\`, `\\*`, `\\[2pt]`): its words go on on the next line. */
const BREAK = /^\\\\\*?(?:\s*\[[^\]]*\])?$/;
/** `\and`, between two authors. */
const AND = '\\and';

/**
 * A field's words as shown: its text, an escape as the character it is, a line break (`\\`) as a
 * new line, `\and` as a space. Null where it has an atom of any other kind (a formula, a macro):
 * what the PDF prints for it is not its source, and it cannot be matched.
 */
export function wordsOf(f: Field, text: string): string | null {
  if (!f.pieces) return null;
  let out = '';
  for (const p of f.pieces) {
    if (p.k === 'text') out += text.slice(p.s, p.e);
    else if (p.k === 'esc') out += p.ch ?? '';
    else if (p.k === 'ws') out += ' ';
    else if (p.k === 'atom') {
      const src = text.slice(p.s, p.e);
      if (p.type === 'raw' && BREAK.test(src)) out += '\n';
      else if (p.type === 'raw' && src === AND) out += ' ';
      else return null;
    }
  }
  return out;
}

const hasOwnFront = (src: string) => /^\s*\\twocolumn\s*\[/.test(src);

/** A raw block the build draws the title in. */
export const isFrontBlock = (node: PMNode) =>
  node.type.name === 'raw_block' &&
  (/^\s*\\maketitle(?![a-zA-Z])/.test(node.attrs.src) || hasOwnFront(node.attrs.src));

/**
 * The fields the title block at `at` (an index of the visual document) prints: for `\maketitle`,
 * those written before it; for ICML's `\twocolumn[…]`, its own. As LaTeX keeps them: the last
 * title and keywords, and every author. Read from the bridge's model, where it has the document's
 * blocks as they are (`partOf`'s rule).
 */
export function frontOf(m: Model, doc: PMNode, at: number): FrontField[] {
  if (at < 0 || at >= doc.childCount) return [];
  const own = hasOwnFront(String(doc.child(at).attrs.src ?? ''));
  const all: FrontField[] = [];
  for (let i = own ? at : 0; i <= at && i < doc.childCount; i++) {
    if (!own && i === at) break;
    if (m.phantom && i === m.phantom.index) continue;
    const block = m.blocks[m.phantom && i > m.phantom.index ? i - 1 : i];
    const body = block?.body;
    if (body?.kind !== 'raw' || !body.front || body.text !== doc.child(i).attrs.src) continue;
    body.front.forEach((f, field) =>
      all.push({
        index: i,
        field,
        name: f.name,
        s: f.s,
        e: f.e,
        source: body.text.slice(f.s, f.e),
        words: wordsOf(f, body.text),
      }),
    );
  }
  const last = (name: Field['name']) => all.findLast((f) => f.name === name);
  return all.filter((f) => f.name === 'author' || f === last(f.name));
}

/** Position of the block printing a declaration changed by the edit in block `i`. */
export function frontOwnerOf(
  m: Model,
  doc: PMNode,
  i: number,
  from: number,
  to: number,
  before: { model: Model; doc: PMNode },
) {
  const earlier = new Map<string, number[]>();
  before.doc.forEach((node, _pos, j) => {
    if (!isFrontBlock(node)) return;
    const label = String(node.attrs.label);
    const positions = earlier.get(label) ?? [];
    positions.push(j);
    earlier.set(label, positions);
  });

  let owner: number | undefined;
  doc.forEach((node, pos, j) => {
    if (owner !== undefined || !isFrontBlock(node)) return;
    // Pair the title blocks in their order for each form, even when earlier blocks moved.
    const priorAt = earlier.get(String(node.attrs.label))?.shift();
    if (j < i) return;
    const fields = frontOf(m, doc, j);
    // A removal leaves a point, which must be inside the declaration's edges.
    const touched = fields.filter((f) => f.index === i && f.s < to && from < f.e);
    if (!touched.length) return;
    // Paper setup can replace the entire preamble, including unchanged declarations.
    const prior = priorAt === undefined ? [] : frontOf(before.model, before.doc, priorAt);
    const source = new Map(prior.map((f) => [keyOf(prior, f), f.source]));
    if (touched.some((f) => f.source !== source.get(keyOf(fields, f)))) owner = pos;
  });
  return owner;
}

/** A field's key: what it is and which of that kind (the second author), not where it is. */
export const keyOf = (fields: readonly FrontField[], f: FrontField) =>
  `${f.name}#${fields.filter((g) => g.name === f.name).indexOf(f)}`;

// ---- matched to the print ----------------------------------------------------------------------

/** The class of a field's box: the field, and the text typed in it, are inside it. */
export const FRONT_CLASS = 'pg-front';

/** A printed line of the block, and the piece of the block's picture it is in. */
export type FrontLine = PrintedLine & { piece: number };

/** Where a field was printed: its lines (`from` to `to`), and the run its words start at. */
export type FrontMatch = { from: number; to: number; run: number };

/**
 * Where the fields were found in the last few prints (`FrontPrint.key`), by field (`keyOf`). A
 * print is a build's: once its title was found in it, it is where that build printed the title,
 * whatever the title is typed into since. A block matched again before the next build (its view
 * drawn again, a field gone and back) is set where it was, not taken for the picture because the
 * words typed since are not the ones printed.
 */
const FOUND = new Map<string, Map<string, FrontMatch>>();

/**
 * The fields found in `print`: by their words (`matchFront`) where the title is found that way;
 * else where they were found in that print before, as the text was then.
 */
export function foundIn(
  key: string,
  lines: readonly PrintedLine[],
  fields: readonly FrontField[],
): Map<FrontField, FrontMatch> {
  const found = matchFront(lines, fields);
  if ([...found.keys()].some((f) => f.name === 'title')) {
    FOUND.delete(key);
    FOUND.set(key, new Map([...found].map(([f, m]) => [keyOf(fields, f), m])));
    if (FOUND.size > 16) FOUND.delete(FOUND.keys().next().value!);
    return found;
  }
  const before = FOUND.get(key);
  if (!before) return found;
  const out = new Map<FrontField, FrontMatch>();
  for (const f of fields) {
    const m = before.get(keyOf(fields, f));
    if (m) out.set(f, m);
  }
  return out;
}

/**
 * Each field with words, found in order among the block's printed lines: lines whose letters and
 * digits are the field's own. Keywords may start after a label the class prints before them, on
 * their first line (amsart's "Key words and phrases."): from a later run of it. A field that is
 * not found is left out; the fields after it are looked for after the last one found.
 */
export function matchFront(
  lines: readonly PrintedLine[],
  fields: readonly FrontField[],
): Map<FrontField, FrontMatch> {
  const out = new Map<FrontField, FrontMatch>();
  const keys = lines.map((l) => lettersOf(lineText(l)));
  let at = 0;
  for (const f of fields) {
    const want = f.words === null ? '' : lettersOf(f.words);
    if (!want) continue;
    let hit: FrontMatch | null = null;
    for (let i = at; i < lines.length && !hit; i++) {
      const runs = lines[i]!.runs;
      const starts = f.name === 'keywords' ? runs.length : 1;
      for (let r = 0; r < starts && !hit; r++) {
        let got = r
          ? lettersOf(
              runs
                .slice(r)
                .map((x) => x.s)
                .join(''),
            )
          : keys[i]!;
        for (let j = i; j < lines.length && j < i + 8; j++) {
          if (j > i) got += keys[j]!;
          if (got === want) {
            hit = { from: i, to: j, run: r };
            break;
          }
          if (!want.startsWith(got)) break;
        }
      }
    }
    if (hit) {
      out.set(f, hit);
      at = hit.to + 1;
    }
  }
  return out;
}

/** How a field is set, as the PDF printed it, in points from its piece's top-left. */
export type FrontPlace = {
  /** The first line's baseline, the size of its type, and the step from line to line. */
  baseline: number;
  size: number;
  step: number;
  /** The lines it was printed on. */
  rows: number;
  /** Its box, left to right: centred on its lines' middle, or from where its words start. */
  left: number;
  width: number;
  centred: boolean;
  /** Printed in capitals where its words are not. */
  capitals: boolean;
  /** Its first line as printed, and how wide: to tell its weight by. */
  printed: string;
  printedWidth: number;
};

/**
 * Where a matched field is set: on its first line's baseline, in that line's size; a field of more
 * lines steps as they did, one of one line by 1.2 of its size (TeX's usual baselines). It is
 * centred where every line's middle is the rectangle's, and set from its first word otherwise.
 */
export function placeOf(
  lines: readonly PrintedLine[],
  m: FrontMatch,
  rect: { x: number; w: number },
  words: string,
): FrontPlace {
  const mine = lines.slice(m.from, m.to + 1);
  const first = mine[0]!;
  const runs: PrintedRun[] = first.runs.slice(m.run);
  const size = Math.max(...mine.map((l) => l.size));
  const step = mine.length > 1 ? (mine.at(-1)!.y - first.y) / (mine.length - 1) : 1.2 * size;
  const middle = (l: PrintedLine, from = 0) => {
    const r = l.runs.slice(from);
    return (r[0]!.x + r.at(-1)!.x + r.at(-1)!.w) / 2;
  };
  const centre = rect.x + rect.w / 2;
  const centred = m.run === 0 && mine.every((l) => Math.abs(middle(l) - centre) < 2);
  const start = runs[0]!.x;
  const half = Math.min(centre - rect.x, rect.x + rect.w - centre);
  const printed = runs.map((r) => r.s).join(' ');
  const capitals = /\p{Lu}/u.test(printed) && !/\p{Ll}/u.test(printed) && /\p{Ll}/u.test(words);
  const end = runs.at(-1)!;
  return {
    baseline: first.y,
    size,
    step,
    rows: mine.length,
    left: centred ? centre - half : start,
    width: centred ? 2 * half : rect.x + rect.w - start,
    centred,
    capitals,
    printed,
    printedWidth: end.x + end.w - start,
  };
}

// ---- drawn and typed in ------------------------------------------------------------------------

// A title being typed in shows its caret and no box round it: a PDF has none (the owner's decision
// of 9 December). The LaTeX drawn as it is shows a dashed outline under the pointer only.
export const FRONT_CSS = `
.pg-hard-wrap .pg-front{position:absolute;z-index:1;box-sizing:border-box;margin:0;background:#fff;color:inherit;text-indent:0;white-space:normal;word-spacing:normal!important;letter-spacing:normal;font-family:var(--pages-font-body,var(--pw-font-serif)),serif;font-weight:400}
.pg-root .pg-galley .pg-front,.pg-root .pg-galley .pg-front *{text-wrap-mode:wrap!important}
.pg-front .pg-front-probe{position:absolute;top:0;left:0;visibility:hidden;pointer-events:none}
.pg-front .pg-front-probe span{display:inline-block;width:0;height:0}
.pg-front .pg-front-text{outline:none;white-space:pre-wrap;border-radius:2px}
.pg-front .pg-front-text .pg-front-line{margin:0;padding:0;text-indent:0;white-space:pre-wrap}
.pg-front .pg-front-text .pw-atom{font-family:var(--pw-font-mono),monospace;font-size:.6em;color:#14325c}
.pg-front .pg-front-text .pg-front-break{display:block;height:0}
.pg-front .pg-front-text .pg-front-and{display:inline-block;width:2em}
.pg-hard-wrap .pg-front-band{position:absolute;left:0;z-index:1;background:#fff;pointer-events:none}
.pg-hard-wrap .pg-front-raw{position:absolute;left:0;z-index:2;cursor:text;border-radius:2px;background:transparent}
.pg-hard-wrap .pg-front-raw:hover,.pg-hard-wrap .pg-front-raw:focus-visible{outline:1.5px dashed #2f6fd0;outline-offset:1px}
.pg-root[data-reading] .pg-front{position:static;width:auto!important}
.pg-root[data-reading] .pg-front-band,.pg-root[data-reading] .pg-front-raw{display:none}
`;

/** A field's name to a screen reader: "Paper title" (as the old field was, and as arriving on the
 * block says it), "Authors" (or "Author 2" of several), "Keywords". */
const nameOf = (fields: readonly FrontField[], f: FrontField) => {
  if (f.name === 'title') return 'Paper title';
  if (f.name === 'keywords') return 'Keywords';
  const authors = fields.filter((g) => g.name === 'author');
  return authors.length === 1 ? 'Authors' : `Author ${authors.indexOf(f) + 1}`;
};

/**
 * A field's words are a line of the title block, not a paragraph of the paper: not a `<p>` in the
 * galley, where the paper's paragraphs are the only ones (a test's, or a reader's, "first
 * paragraph" was the title). A title's line break, and `\and`: drawn as the PDF has them, not as
 * their LaTeX.
 */
const ATOMS: Record<string, NodeViewConstructor> = {
  paragraph: () => {
    const dom = document.createElement('div');
    dom.className = 'pg-front-line';
    return { dom, contentDOM: dom };
  },
  raw_inline: (node) => {
    const src = String(node.attrs.src);
    const dom = document.createElement('span');
    if (BREAK.test(src)) dom.className = 'pg-front-break';
    else if (src === AND) dom.className = 'pg-front-and';
    else {
      dom.className = 'pw-atom pw-raw_inline';
      dom.textContent = src;
    }
    return { dom };
  },
};

export type FrontEnv = {
  bridge: Bridge;
  /** The page's editor, and where the block is in it now. */
  view: EditorView;
  getPos: () => number | undefined;
  editable(): boolean;
  say?(message: string): void;
  undo?: { undo(): void; redo(): void; stop?(): void };
  /** The block's fields as the text has them now. */
  fields(): FrontField[];
  /** Where the block's `index`-th sibling starts: a field's block. */
  startOf(index: number): number;
  /** Open a field's LaTeX over its part of the picture, `top` pixels down the block. */
  openSource(f: FrontField, top: number): void;
  /** The keyboard back to the page: the block selected, or the text after (before) it. */
  select(): void;
  leave(dir: 1 | -1): void;
  /** Its height changed: the layout is made again. */
  resize(): void;
};

/** What the block printed, as `show` is given it: its lines, its pieces, CSS pixels to a point. */
export type FrontPrint = {
  key: string;
  lines: FrontLine[];
  rects: readonly { x: number; y: number; w: number; h: number }[];
  px: number;
};

type Drawn = {
  key: string;
  f: FrontField;
  place: FrontPlace;
  /** The piece of the picture it was printed in, that piece's top in points, CSS px to a point. */
  piece: number;
  rectY: number;
  px: number;
  box: HTMLElement;
  probe: HTMLElement;
  part: PartEditor;
  lineH: number;
};

/** An author in markup: the part of the picture between the fields drawn around it. */
type Raw = { key: string; el: HTMLElement; before: Drawn; after: Drawn | null; top: number };

/**
 * The fields of a title block drawn over its picture. `host` is the box its picture is drawn in
 * (hard.ts's root): the fields are set in it, from its top, where the PDF has them.
 */
export class Front {
  private drawn: Drawn[] = [];
  private raw: Raw | null = null;
  private bands: HTMLCanvasElement[] = [];
  /** What is shown was matched to (`FrontPrint.key`), and the print last given. */
  private shown = '';
  private print: FrontPrint | null = null;
  /** A print given while a field had the keyboard: matched once it is left. */
  private waiting = false;
  private extraPx = 0;
  private dead = false;
  private readonly env: FrontEnv;
  private readonly host: HTMLElement;

  constructor(env: FrontEnv, host: HTMLElement) {
    this.env = env;
    this.host = host;
  }

  /** Whether the title is drawn as text (the block is matched). */
  matched(): boolean {
    return this.drawn.some((d) => d.f.name === 'title');
  }

  /** How much taller than its picture the fields make it, in pixels. */
  extra(): number {
    return this.extraPx;
  }

  /** Whether an event's target is one of its parts (not the page's to handle). */
  contains(target: EventTarget | null): boolean {
    return (
      target instanceof Node &&
      (this.drawn.some((d) => d.box.contains(target)) || !!this.raw?.el.contains(target))
    );
  }

  /** The title as shown, or null where it is not drawn as text. */
  title(): string | null {
    const t = this.drawn.find((d) => d.f.name === 'title');
    return t ? t.part.view.state.doc.textContent : null;
  }

  /** Put the caret in the title, at one end; false where it is not drawn as text. */
  focusTitle(at: 'start' | 'end'): boolean {
    const t = this.drawn.find((d) => d.f.name === 'title');
    if (!t) return false;
    t.part.focus(at);
    return true;
  }

  /**
   * Set the fields over what the build printed (`print`), or take them away (null): the picture
   * shows. Matched again only for another build or rectangle; while one of the fields has the
   * keyboard, what is shown stays until it is left.
   */
  show(print: FrontPrint | null) {
    if (this.dead) return;
    this.print = print;
    const key = print?.key ?? '';
    if (key === this.shown) return this.measure();
    if (this.focused()) {
      this.waiting = true;
      return this.measure();
    }
    this.waiting = false;
    this.shown = key;
    this.clear();
    if (print) this.match(print);
    this.measure();
  }

  /** The text changed (an edit here, a co-author's, an undo): what is shown follows. */
  sync() {
    if (this.dead) return;
    const fields = this.env.fields();
    let gone = false;
    for (const d of this.drawn) {
      const f = fields.find((g) => keyOf(fields, g) === d.key);
      if (f) d.f = f;
      if (!f || !d.part.sync()) gone = true;
    }
    if (this.raw && !fields.some((g) => keyOf(fields, g) === this.raw!.key)) gone = true;
    // A field that is no longer words, or no longer there: the block is matched again.
    if (gone && !this.focused()) {
      this.shown = '';
      return this.show(this.print);
    }
    this.measure();
  }

  destroy() {
    this.dead = true;
    this.clear();
  }

  // ---- inside --------------------------------------------------------------------------------

  private focused() {
    const a = document.activeElement;
    return !!a && this.contains(a);
  }

  private clear() {
    for (const d of this.drawn) {
      d.part.view.destroy();
      d.box.remove();
    }
    this.drawn = [];
    this.raw?.el.remove();
    this.raw = null;
    for (const b of this.bands) b.remove();
    this.bands = [];
  }

  /** Each field found in the print drawn over it, where the title is found; else none. */
  private match(print: FrontPrint) {
    const fields = this.env.fields();
    const found = foundIn(print.key, print.lines, fields);
    if (![...found.keys()].some((f) => f.name === 'title')) return;
    for (const f of fields) {
      const m = found.get(f);
      if (!m || f.words === null) continue;
      const line = print.lines[m.from]!;
      const rect = print.rects[line.piece]!;
      const made = this.make(
        fields,
        f,
        placeOf(print.lines, m, rect, f.words),
        line.piece,
        rect,
        print.px,
      );
      if (made) this.drawn.push(made);
    }
    // One author not drawn as words: its part of the picture, between the fields drawn around it.
    const authors = fields.filter((f) => f.name === 'author' && !this.drawn.some((d) => d.f === f));
    if (authors.length !== 1) return;
    const at = fields.indexOf(authors[0]!);
    const before = this.drawn.filter((d) => fields.indexOf(d.f) < at).at(-1);
    const after = this.drawn.find((d) => fields.indexOf(d.f) > at) ?? null;
    if (before && (!after || after.piece === before.piece))
      this.makeRaw(keyOf(fields, authors[0]!), nameOf(fields, authors[0]!), before, after);
  }

  private noteOf(key: string): Note | null {
    const fields = this.env.fields();
    const f = fields.find((g) => keyOf(fields, g) === key);
    const { view } = this.env;
    if (!f || view.isDestroyed) return null;
    return this.env.bridge.titlePart(view.state, this.env.startOf(f.index), f.field);
  }

  private make(
    fields: readonly FrontField[],
    f: FrontField,
    place: FrontPlace,
    piece: number,
    rect: { x: number; y: number },
    px: number,
  ): Drawn | null {
    const key = keyOf(fields, f);
    const note = this.noteOf(key);
    if (!note) return null;
    const box = document.createElement('div');
    box.className = FRONT_CLASS;
    box.dataset.field = f.name;
    // The title is the paper's heading (DESIGN 3.2).
    if (f.name === 'title') {
      box.setAttribute('role', 'heading');
      box.setAttribute('aria-level', '1');
    }
    // A press in a field is the field's: not a press beside the text (view.ts), nor one on the
    // picture (hardview.ts).
    box.addEventListener('mousedown', (e) => e.stopPropagation());
    const probe = document.createElement('div');
    probe.className = 'pg-front-probe';
    probe.setAttribute('aria-hidden', 'true');
    probe.append(document.createElement('span'));
    const live = () => !this.dead && this.drawn.some((d) => d.key === key && d.box === box);
    const part = partEditor(
      {
        bridge: this.env.bridge,
        now: () => this.noteOf(key),
        editable: () => this.env.editable(),
        say: this.env.say,
        undo: this.env.undo,
        label: nameOf(fields, f),
        className: 'pg-front-text',
        live,
        exit: (how) => this.exit(key, how),
        applied: () => this.measure(),
        nodeViews: ATOMS,
      },
      note,
    );
    // What is typed in a field is an undo step of its own.
    part.view.dom.addEventListener('focus', () => this.env.undo?.stop?.());
    // A build that came while it was typed in is matched once it is left.
    part.view.dom.addEventListener('blur', () =>
      queueMicrotask(() => {
        if (!live() || this.focused() || !this.waiting) return;
        this.shown = '';
        this.show(this.print);
      }),
    );
    box.append(probe, part.view.dom);
    box.style.fontSize = `${place.size * px}px`;
    const lineH = place.step * px;
    box.style.lineHeight = `${lineH}px`;
    box.style.textAlign = place.centred ? 'center' : 'left';
    if (place.capitals) box.style.textTransform = 'uppercase';
    box.style.left = `${round((place.left - rect.x) * px + (this.canvasAt(piece)?.offsetLeft ?? 0))}px`;
    box.style.width = `${round(place.width * px)}px`;
    this.host.append(box);
    box.style.fontWeight = String(weightOf(box, place, px));
    return { key, f, place, piece, rectY: rect.y, px, box, probe, part, lineH };
  }

  /** An author in markup: a click on its part of the picture (or Enter) opens its LaTeX there. */
  private makeRaw(key: string, name: string, before: Drawn, after: Drawn | null) {
    const el = document.createElement('div');
    el.className = 'pg-front-raw';
    el.setAttribute('role', 'button');
    el.tabIndex = -1;
    el.setAttribute('aria-label', `${name}: edit ${name === 'Authors' ? 'their' : 'its'} LaTeX`);
    const raw: Raw = { key, el, before, after, top: 0 };
    const open = () => {
      const fields = this.env.fields();
      const f = fields.find((g) => keyOf(fields, g) === key);
      if (f) this.env.openSource(f, raw.top);
    };
    el.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      e.preventDefault();
    });
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => {
      const go =
        e.key === 'Enter' || e.key === ' '
          ? open
          : e.key === 'Escape'
            ? () => this.env.select()
            : e.key === 'Tab'
              ? () => this.go(key, e.shiftKey ? -1 : 1)
              : null;
      if (!go) return;
      e.preventDefault();
      e.stopPropagation();
      go();
    });
    this.raw = raw;
    this.host.append(el);
  }

  /** The canvas of piece `i` of the picture, in the host. */
  private canvasAt(i: number): HTMLCanvasElement | null {
    return this.host.querySelectorAll<HTMLCanvasElement>('canvas.pg-hard-crop')[i] ?? null;
  }

  /** Where a field's box starts, before anything is moved: its first baseline where the PDF has it. */
  private topOf(d: Drawn) {
    const base = (d.probe.firstElementChild as HTMLElement | null)?.offsetTop ?? 0;
    return (this.canvasAt(d.piece)?.offsetTop ?? 0) + (d.place.baseline - d.rectY) * d.px - base;
  }

  /**
   * Each field on its printed baseline, as many rows as its words take; what is below a field
   * that gained rows is set that much lower: the fields after it, and the rest of the picture
   * (copied lower, over a white ground). The block is as much taller.
   */
  private measure() {
    if (this.dead) return;
    const order = [...this.drawn].sort((a, b) => this.topOf(a) - this.topOf(b));
    let shift = 0;
    const cuts: { from: number; to: number; shift: number }[] = [];
    const moved = new Map<Drawn, { bottom: number; shift: number }>();
    order.forEach((d, i) => {
      const top = this.topOf(d);
      const printed = d.place.rows * d.lineH;
      const rows = Math.max(1, Math.round(d.part.view.dom.offsetHeight / d.lineH));
      const extra = Math.max(0, rows - d.place.rows) * d.lineH;
      d.box.style.top = `${round(top + shift)}px`;
      d.box.style.minHeight = `${round(printed)}px`;
      shift += extra;
      moved.set(d, { bottom: top + printed, shift });
      const next = order[i + 1];
      cuts.push({ from: top + printed, to: next ? this.topOf(next) : Infinity, shift });
    });
    // The author in markup: from the field before it to the one after it, or the piece's end.
    const raw = this.raw;
    if (raw) {
      const c = this.canvasAt(raw.before.piece);
      const { bottom: top, shift: s } = moved.get(raw.before)!;
      const bottom = raw.after ? this.topOf(raw.after) : c ? c.offsetTop + c.offsetHeight : top;
      raw.top = round(top + s);
      raw.el.hidden = bottom - top < 4;
      raw.el.style.top = `${raw.top}px`;
      raw.el.style.height = `${round(bottom - top)}px`;
      raw.el.style.width = `${this.host.clientWidth}px`;
    }
    this.drawBands(cuts.filter((c) => c.shift > 0));
    this.host.style.paddingBottom = shift ? `${round(shift)}px` : '';
    if (Math.abs(shift - this.extraPx) >= 0.5) {
      this.extraPx = shift;
      this.env.resize();
    }
  }

  /** The picture below a field that gained rows, copied that much lower. */
  private drawBands(cuts: { from: number; to: number; shift: number }[]) {
    for (const b of this.bands) b.remove();
    this.bands = [];
    const canvases = [...this.host.querySelectorAll<HTMLCanvasElement>('canvas.pg-hard-crop')];
    const end = Math.max(0, ...canvases.map((c) => c.offsetTop + c.offsetHeight));
    const width = this.host.clientWidth;
    const scale = window.devicePixelRatio || 1;
    for (const cut of cuts) {
      const { from, shift } = cut;
      const to = Math.min(cut.to, end);
      if (to - from < 1 || !width) continue;
      const band = document.createElement('canvas');
      band.className = 'pg-front-band';
      band.setAttribute('aria-hidden', 'true');
      band.width = Math.ceil(width * scale);
      band.height = Math.ceil((to - from) * scale);
      band.style.width = `${width}px`;
      band.style.height = `${round(to - from)}px`;
      band.style.top = `${round(from + shift)}px`;
      const ctx = band.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, band.width, band.height);
        for (const c of canvases) {
          const top = c.offsetTop;
          const h = c.offsetHeight;
          const a = Math.max(from, top);
          const z = Math.min(to, top + h);
          if (z <= a || !c.width || !h) continue;
          const k = c.height / h;
          ctx.drawImage(
            c,
            0,
            (a - top) * k,
            c.width,
            (z - a) * k,
            c.offsetLeft * scale,
            (a - from) * scale,
            c.offsetWidth * scale,
            (z - a) * scale,
          );
        }
      }
      // Under the fields that moved down with it, over the picture it was cut from.
      this.host.insertBefore(band, this.drawn[0]?.box ?? null);
      this.bands.push(band);
    }
  }

  /** The keyboard to the next field that way, or out of the block. */
  private go(key: string, dir: 1 | -1) {
    const stops: { key: string; focus(at: 'start' | 'end'): void }[] = [];
    const fields = this.env.fields();
    for (const f of fields) {
      const k = keyOf(fields, f);
      const d = this.drawn.find((x) => x.key === k);
      const raw = this.raw;
      if (d) stops.push({ key: k, focus: (at) => d.part.focus(at) });
      else if (raw?.key === k && !raw.el.hidden)
        stops.push({ key: k, focus: () => raw.el.focus() });
    }
    const next = stops[stops.findIndex((s) => s.key === key) + dir];
    if (next) next.focus(dir > 0 ? 'start' : 'end');
    else if (dir > 0) this.env.leave(1);
    else this.env.select();
  }

  /** The keys that leave a field: on to the next field, back to the block, or past it. */
  private exit(key: string, how: MiniExit) {
    if (how === 'blur') return true;
    this.env.undo?.stop?.();
    queueMicrotask(() => {
      if (how === 'escape') this.env.select();
      else this.go(key, how === 'after' ? 1 : -1);
    });
    return true;
  }
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * The weight a field is drawn in: the one whose width of its printed first line is nearer the
 * PDF's (TeX's bold is a tenth or more wider than its roman).
 */
function weightOf(box: HTMLElement, place: FrontPlace, px: number): 400 | 700 {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx || !place.printedWidth) return 400;
  const family = getComputedStyle(box).fontFamily;
  const width = (weight: number) => {
    ctx.font = `${weight} ${place.size * px}px ${family}`;
    return ctx.measureText(place.printed).width;
  };
  const want = place.printedWidth * px;
  return Math.abs(width(700) - want) < Math.abs(width(400) - want) ? 700 : 400;
}
