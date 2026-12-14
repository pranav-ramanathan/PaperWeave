// Keeps one visual document in step with one shared LaTeX text.
import {
  captionText,
  contained,
  containedNear,
  containedTyped,
  DEFAULT_TRANSPARENT,
  escape,
  HALF,
  inPair,
  parse,
  reparse,
  sourceOnly,
  typedArgumentHazard,
  type Piece,
  type Unchanged,
  unescapeTyping,
} from '@paperweave/latex';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { ReplaceAroundStep, ReplaceStep } from '@tiptap/pm/transform';
import {
  type EditorState,
  NodeSelection,
  Selection,
  TextSelection,
  type Transaction,
} from '@tiptap/pm/state';
import * as Y from 'yjs';
import { formulaText, needs, pasteable } from './clipboard.ts';
import {
  type FloatPart,
  locate,
  type Part,
  model,
  type Model,
  noteOf,
  partAt,
  partOf,
  projector,
  toSrc,
} from './project.ts';
import { textOf } from './text.ts';
import {
  type Across,
  diff,
  type Edit,
  emphEdit,
  guard,
  hasProtectedSource,
  plainSlice,
  translate,
  type Translation,
} from './translate.ts';

export type Host = { getState(): EditorState; dispatch(tr: Transaction): void };

/** A structural edit: applied only if the text it was built against is still there. */
export type Command = {
  key: string;
  from: Y.RelativePosition;
  to: Y.RelativePosition;
  expected: string;
  replacement: string;
  /** The replacement of one inline atom: refused if it would spill into the text around it. */
  contained?: boolean;
  /**
   * With `contained`: the environments beyond the default that the paper's text counts as prose
   * (its own `\\newtheorem` names). The check reads the text around the atom with this set, as the
   * editor that built the command did.
   */
  prose?: string[];
};
export type CommandResult = 'applied' | 'duplicate' | 'conflict';

/**
 * A footnote's note (P27), or a float's caption or table cell (P29a), open for typing: its words
 * as a document of their own (one paragraph), and the model its edits are translated against
 * (`noteOf`, `partOf`).
 */
export type Note = { doc: PMNode; model: Model; part?: Part };

type Split = { at: number; paragraph: PMNode; index: number; offset: number };
type SplitChange = { kind: 'insert' | 'remove'; split: Split };
type Pending = Translation & { splitChange?: SplitChange };
const splitChange = Symbol('paragraph split');

export class Bridge {
  /**
   * The parse of the shared text and what the visual document is drawn from. Read through this,
   * it is of the text as it is now: a bridge at rest (`rest`) catches up first.
   */
  get model(): Model {
    this.flush();
    return this.current;
  }
  set model(next: Model) {
    this.current = next;
  }
  private current!: Model;
  /** What the visual editor last showed where a frozen block now is, by frozen-block order. */
  lastGood = new Map<number, string>();
  /** Called when an edit is refused because the visual editor cannot express it. */
  onReject: () => void = () => {};
  private host: Host | null = null;
  private pending = new WeakMap<Transaction, Pending>();
  private seen = new Set<string>();
  private readonly preserveSplitSeparator: boolean;
  /** The two LFs written by Enter, and the paragraph as it was before the split. */
  private split: Split | undefined;
  private restored = new WeakMap<Transaction, PMNode>();
  /** Set while a change that leaves a list is drawn: the caret goes to the phantom paragraph. */
  private leaving = false;
  /** How long the shared text was when this bridge last heard of it. */
  private length = 0;
  /**
   * Changes heard at rest and not drawn yet: how far from each end they left the text as the
   * model has it (null: not known, the texts are compared whole).
   */
  private behind: { known: Unchanged | null } | null = null;
  private later: ((run: () => void) => void) | null = null;
  /** The shared text changed (here or anyone's): what its event says of where narrows the reparse. */
  private observer = (event: Y.YTextEvent) => {
    const delta = event.delta;
    this.split = undefined;
    let restored: Split | undefined;
    const change: SplitChange | undefined =
      this.preserveSplitSeparator && event.transaction.origin === this
        ? event.transaction.meta.get(splitChange)
        : undefined;
    if (change) {
      const { at } = change.split;
      const op = delta.at(-1);
      if ((delta[0]?.retain ?? 0) === at && delta.length === (at ? 2 : 1)) {
        if (change.kind === 'insert' && op?.insert === '\n\n') this.split = change.split;
        if (change.kind === 'remove' && op?.delete === 2) restored = change.split;
      }
    }
    const known = unchangedOf(delta, this.length, this.ytext.length);
    this.length = this.ytext.length;
    if (!this.later) return this.sync(known ?? undefined, restored);
    // At rest: the change is only noted. Two changes leave alone what both left alone.
    const had = this.behind;
    this.behind = {
      known: !had
        ? known
        : had.known && known
          ? {
              same: Math.min(had.known.same, known.same),
              tail: Math.min(had.known.tail, known.tail),
            }
          : null,
    };
    if (!had) this.later(() => this.flush());
  };
  private project: (m: Model) => PMNode;
  readonly ytext: Y.Text;

  /** True for a file that is shown but only edited in the source editor. */
  private whole: boolean;

  constructor(
    ytext: Y.Text,
    schema: Schema,
    opts: {
      transparent?: ReadonlySet<string>;
      sourceOnly?: boolean;
      ligatures?: boolean;
      preserveSplitSeparator?: boolean;
    } = {},
  ) {
    this.ytext = ytext;
    this.project = projector(schema);
    this.whole = !!opts.sourceOnly;
    this.preserveSplitSeparator = !!opts.preserveSplitSeparator;
    const src = ytext.toString();
    this.model = model(
      this.whole
        ? sourceOnly(src)
        : parse(src, opts.transparent ?? DEFAULT_TRANSPARENT, { ligatures: opts.ligatures }),
    );
    this.length = ytext.length;
    ytext.observe(this.observer);
  }

  /**
   * Let the visual document rest: its editor is not on the screen (the hidden visual editor while
   * Pages shows), so a change to the shared text is not drawn in it in the task of the key that
   * made it, but when `later` runs what it is given (after the frame, say), all the changes since
   * in one go. Anything that reads the model before that catches up first (`model`, `flush`).
   * `null`: back to following every change as it comes, caught up now.
   */
  rest(later: ((run: () => void) => void) | null) {
    this.later = later;
    if (!later) this.flush();
  }

  /** Draw what was heard at rest. Nothing to do for a bridge that is up to date. */
  flush() {
    const due = this.behind;
    if (!due) return;
    this.behind = null;
    this.sync(due.known ?? undefined);
  }

  doc() {
    return this.project(this.model);
  }
  attach(host: Host) {
    this.host = host;
  }
  destroy() {
    this.ytext.unobserve(this.observer);
    // Nothing more is drawn, not even what was heard at rest.
    this.behind = null;
    this.later = null;
  }

  /** Decide whether a visual transaction may go ahead. Wire to filterTransaction. */
  filter = (tr: Transaction, state: EditorState): boolean => {
    if (!tr.docChanged || tr.getMeta('projection')) return true;
    const step = tr.steps.length === 1 ? tr.steps[0] : null;
    const plain = step instanceof ReplaceStep && !step.slice.openStart && !step.slice.openEnd;
    const hint = plain ? { from: step.from, to: step.to, size: step.slice.size } : undefined;
    // A selection from one text block into another, deleted or typed over in one step.
    const sel = state.selection;
    let across: Across | undefined;
    if (
      (step instanceof ReplaceStep || step instanceof ReplaceAroundStep) &&
      sel instanceof TextSelection &&
      !sel.empty &&
      !sel.$from.sameParent(sel.$to) &&
      // The step is the selection's own: it starts at the selection's start, or at the edge of
      // that block, and ends in the block the selection ends in (the editor steps over block
      // boundaries, and re-wraps a list item, at the edge of a heading or a list).
      step.from <= sel.from &&
      step.from >= sel.$from.before(1) &&
      step.to >= sel.to - sel.$to.depth &&
      step.to <= sel.$to.after(1)
    ) {
      let paras: string[] | null = null;
      if (step instanceof ReplaceStep) {
        paras = plainSlice(step.slice);
      } else {
        let text = '';
        let blocks = 0;
        let words = true;
        step.slice.content.descendants((n) => {
          if (n.isTextblock) blocks++;
          if (n.isText) text += n.text;
          if (n.isLeaf && (!n.isText || n.marks.length)) words = false;
        });
        if (words && blocks <= 1) paras = text ? [text] : [];
      }
      if (paras) across = { from: sel.from, to: sel.to, paras };
    }
    // Enter: one cut through a text block and nothing else.
    const split =
      step instanceof ReplaceStep &&
      step.from === step.to &&
      step.slice.size === 2 &&
      step.slice.openStart === 1 &&
      step.slice.openEnd === 1
        ? step.from
        : undefined;
    const join =
      hint?.size === 0 &&
      hint.to - hint.from === 2 &&
      sel instanceof TextSelection &&
      sel.empty &&
      (sel.from === hint.to || sel.from === hint.from);
    const inverse = join ? this.split : undefined;
    const t: Pending | null = translate(
      this.model,
      state.doc,
      tr.doc,
      hint,
      across,
      split,
      inverse?.at,
    );
    if (!t) {
      // Backspace or Delete at an edge that cannot be joined, with nothing selected: nothing to say.
      const quiet = step instanceof ReplaceStep && step.slice.size === 0 && state.selection.empty;
      if (!quiet) this.onReject();
      return false;
    }
    // An edit that starts or ends between the halves of an emoji, or writes half of one, would
    // make the shared text turn the half into U+FFFD. The caret is never put there, so refuse.
    const src = this.model.parsed.src;
    if (t.edits.some((e) => inPair(src, e.from) || inPair(src, e.to) || HALF.test(e.insert))) {
      this.onReject();
      return false;
    }
    if (inverse && t.restoresSplit) {
      t.splitChange = { kind: 'remove', split: inverse };
      this.restored.set(tr, inverse.paragraph);
    }
    const [edit] = t.edits;
    if (
      this.preserveSplitSeparator &&
      split === sel.from &&
      sel instanceof TextSelection &&
      sel.empty &&
      sel.$from.depth === 1 &&
      sel.$from.parent.type.name === 'paragraph' &&
      sel.$from.parentOffset > 0 &&
      sel.$from.parentOffset < sel.$from.parent.content.size &&
      tr.selection instanceof TextSelection &&
      tr.selection.empty &&
      tr.selection.from === split + 2 &&
      t.edits.length === 1 &&
      edit.from === edit.to &&
      edit.insert === '\n\n'
    )
      t.splitChange = {
        kind: 'insert',
        split: {
          at: edit.from,
          paragraph: sel.$from.parent,
          index: sel.$from.index(0),
          offset: sel.$from.parentOffset,
        },
      };
    this.pending.set(tr, t);
    return true;
  };

  /** The original paragraph of a proven inverse join, also passed to its source projection. */
  restoredParagraph(tr: Transaction): PMNode | undefined {
    return this.restored.get(tr);
  }

  /** Write an accepted transaction's edits to the shared text. Call after it is applied. */
  applied = (tr: Transaction) => {
    if (tr.getMeta('projection')) return;
    const t = this.pending.get(tr);
    if (t) this.split = undefined;
    // A just-opened empty paragraph lasts only while the caret is in it.
    let phantom = t ? t.phantom : this.model.phantom;
    const $head = tr.doc.resolve(tr.selection.head);
    if (phantom && !t?.leave && ($head.depth !== 1 || $head.index(0) !== phantom.index))
      phantom = null;
    const dropped = phantom !== this.model.phantom;
    this.model.phantom = phantom;
    // Leaving a list: the caret was in the \item that is gone. The same transaction that draws
    // the change puts it in the paragraph after the list (see sync).
    this.leaving = !!t?.leave;
    try {
      if (t?.edits.length) this.splice(t.edits, t.splitChange);
      else if (t || dropped) this.sync();
    } finally {
      this.leaving = false;
    }
  };

  /**
   * The note of the footnote whose mark is the atom at `pos` of the visual document (P27), or null
   * where it is not one whose words are running text. Asked again for every edit: the note is
   * where the text has it now.
   */
  note(state: EditorState, pos: number): Note | null {
    const m = noteOf(this.model, state.doc, pos);
    return m && { doc: this.project(m), model: m };
  }

  /**
   * The caption, or a cell, of the figure or table that is the block at `pos` of the visual
   * document (P29a), or null where the parser did not read it as words. It is typed in as a note
   * is (`noteFilter`, `noteApplied`): every edit is a splice inside the caption's braces, or of
   * the cell's own words. Asked again for every edit, as `note` is.
   */
  floatPart(state: EditorState, pos: number, which: FloatPart): Note | null {
    const m = partOf(this.model, state.doc, pos, which);
    return m && { doc: this.project(m), model: m, part: which };
  }

  /**
   * The title, an author or the keywords that is field `field` of the block at `pos` of the
   * visual document (P20a): the preamble, the command's own line, or ICML's `\\twocolumn[…]`. Null
   * where the parser did not read it as words (an author in a class's own markup, `\\thanks`, a
   * title with a blank line in it). Typed in as a caption is: every edit a splice inside its braces.
   */
  titlePart(state: EditorState, pos: number, field: number): Note | null {
    const which = { field };
    const m = partOf(this.model, state.doc, pos, which);
    return m && { doc: this.project(m), model: m, part: which };
  }

  /**
   * Decide whether a transaction of a note's own editor may go ahead (as `filter` does for the
   * page's): it is translated against the note's model, so that what it writes is a splice of the
   * note's words. It must leave the note one paragraph (a blank line would end the footnote's
   * paragraph), and every edit must be inside the note's braces. A caption or a cell (P29a) is
   * held to the same: one paragraph, every edit between its `pre` and its `post`. And the text
   * written must read back as the part typed: a cell's words are read without the space before
   * them, and a table whose grid an edit would break has no cells (`reads`).
   */
  noteFilter(note: Note, tr: Transaction, state: EditorState): boolean {
    if (!tr.docChanged) return true;
    const step = tr.steps.length === 1 ? tr.steps[0] : null;
    const plain = step instanceof ReplaceStep && !step.slice.openStart && !step.slice.openEnd;
    const hint = plain ? { from: step.from, to: step.to, size: step.slice.size } : undefined;
    const one = tr.doc.childCount === 1 && tr.doc.child(0).type.name === 'paragraph';
    const t = one ? translate(note.model, state.doc, tr.doc, hint) : null;
    const { start, body } = note.model.blocks[0];
    const pieces = (body as { pieces: Piece[] }).pieces;
    const lo = start + pieces[0].e;
    const hi = start + pieces[pieces.length - 1].s;
    const src = this.model.parsed.src;
    if (
      !t ||
      t.edits.some(
        (e) =>
          e.from < lo ||
          e.to > hi ||
          inPair(src, e.from) ||
          inPair(src, e.to) ||
          HALF.test(e.insert),
      ) ||
      (note.part && !this.reads(note, t.edits, tr.doc))
    ) {
      const quiet = step instanceof ReplaceStep && step.slice.size === 0 && state.selection.empty;
      if (!quiet) this.onReject();
      return false;
    }
    this.pending.set(tr, t);
    return true;
  }

  /**
   * Whether the text with `edits` made reads the float's part (P29a), or the field (P20a), as
   * `doc`: the parse of that text has the part, and it shows what was typed. Without this a space
   * typed before a cell's words would be in the file and not in the cell, and the next letter
   * typed after it would go after the words.
   */
  private reads(note: Note, edits: Edit[], doc: PMNode): boolean {
    let next = this.model.parsed.src;
    for (const e of [...edits].reverse())
      next = next.slice(0, e.from) + e.insert + next.slice(e.to);
    const again = partAt(
      model(reparse(this.model.parsed, next)),
      note.model.blocks[0].start,
      note.part!,
    );
    return !!again && this.project(again).eq(doc);
  }

  /** Write an accepted transaction of a note's editor to the shared text (as `applied`). */
  noteApplied(tr: Transaction) {
    const t = this.pending.get(tr);
    if (t?.edits.length) this.splice(t.edits);
  }

  private splice(edits: Edit[], change?: SplitChange) {
    this.ytext.doc!.transact((transaction) => {
      if (change) transaction.meta.set(splitChange, change);
      for (const e of [...edits].reverse()) {
        if (e.to > e.from) this.ytext.delete(e.from, e.to - e.from);
        if (e.insert) this.ytext.insert(e.from, e.insert);
      }
    }, this);
  }

  /**
   * Bring the visual document in line with the shared text, touching only what differs. `known`:
   * how far from each end the text is the same as the model's (its change event says).
   */
  sync(known?: Unchanged, restored?: Split) {
    // Whatever was noted at rest is in the text read here.
    if (this.behind) {
      known = undefined;
      this.behind = null;
    }
    const m = this.current;
    const old = m.parsed.src;
    const src = textOf(this.ytext);
    const parsed = this.whole ? sourceOnly(src) : reparse(m.parsed, src, known);
    let phantom = m.phantom;
    if (phantom && src !== old) {
      let p = 0;
      while (p < old.length && old.charCodeAt(p) === src.charCodeAt(p)) p++;
      let s = 0;
      while (s < Math.min(old.length, src.length) - p && old.at(-1 - s) === src.at(-1 - s)) s++;
      const at = phantom.srcPos;
      // Text added exactly at the anchor grew the block before it, so the anchor moves along.
      if (old.length - s <= at) phantom = { ...phantom, srcPos: at + src.length - old.length };
      else if (p < at) phantom = null;
    }
    this.model = model(parsed, phantom);
    if (phantom) phantom.index = this.model.blocks.filter((b) => b.start < phantom.srcPos).length;
    if (!this.host) return;
    const state = this.host.getState();
    const next = this.project(this.model);
    const d = diff(state.doc, next);
    if (!d) return;

    let frozen = 0;
    next.forEach((n) => {
      if (n.type.name !== 'frozen') return;
      if (!this.lastGood.has(frozen))
        this.lastGood.set(frozen, state.doc.textBetween(d.a, d.endA, '\n\n', ' '));
      frozen++;
    });
    for (const k of this.lastGood.keys()) if (k >= frozen) this.lastGood.delete(k);

    const tr = state.tr;
    // One block whose only change is its attributes (the item Enter opens at the end of an item
    // comes with the schema's defaults) keeps its content, and the caret in it: replacing the
    // whole block would put the caret after it, in the item that follows.
    const was1 = state.doc.nodeAt(d.a);
    const now1 = next.nodeAt(d.a);
    const markup =
      was1?.isBlock &&
      now1 &&
      d.endA === d.a + was1.nodeSize &&
      d.endB === d.a + now1.nodeSize &&
      was1.type.create(now1.attrs, was1.content, was1.marks).eq(now1);
    try {
      if (markup) tr.setNodeMarkup(d.a, undefined, now1.attrs);
      else tr.step(new ReplaceStep(d.a, d.endA, next.slice(d.a, d.endB)));
    } catch {
      tr.replaceWith(0, state.doc.content.size, next.content);
    }
    // When everything is replaced (a file's text arriving, say) the selection is left on the
    // whole document, where the next key pressed would replace the file. Put the caret at the
    // first place text can go.
    if (d.a === 0 && d.endA === state.doc.content.size)
      tr.setSelection(Selection.findFrom(tr.doc.resolve(0), 1, true) ?? Selection.atStart(tr.doc));
    // The caret's text was taken away (its paragraph went): the selection would land on or beside
    // a block, where the next key is refused. Put it at the nearest place text can go.
    const was = state.selection;
    if (!(d.a === 0 && d.endA === state.doc.content.size) && was instanceof TextSelection) {
      const now = tr.selection;
      if (!(now instanceof TextSelection && now.$head.parent.inlineContent)) {
        const $at = tr.doc.resolve(
          Math.max(0, Math.min(tr.mapping.map(was.head, -1), tr.doc.content.size)),
        );
        const near = Selection.findFrom($at, -1, true) ?? Selection.findFrom($at, 1, true);
        if (near) tr.setSelection(near);
      }
    }
    if (this.leaving && phantom) {
      let at = 0;
      for (let i = 0; i < phantom.index; i++) at += tr.doc.child(i).nodeSize;
      if (tr.doc.child(phantom.index).type.name === 'paragraph')
        tr.setSelection(TextSelection.create(tr.doc, at + 1));
    }
    if (restored) {
      const { selection } = tr;
      const { $head } = selection;
      if (
        selection instanceof TextSelection &&
        selection.empty &&
        $head.depth === 1 &&
        $head.index(0) === restored.index &&
        $head.parent.eq(restored.paragraph)
      ) {
        // Mapping a reinserted space puts the caret after it, even if Enter was before it.
        const at = $head.start() + restored.offset;
        if (selection.head !== at) tr.setSelection(TextSelection.create(tr.doc, at));
        this.restored.set(tr, restored.paragraph);
      }
    }
    this.host.dispatch(tr.setMeta('projection', true).setMeta('addToHistory', false));
  }

  /** Build the command that toggles emphasis on the selection, or null if it does not nest. */
  emphCommand(state: EditorState): Command | null {
    return this.markCommand(state, 'emph');
  }

  /** The same for \\textbf (or \\emph): a mark around the selection that is not it is left alone. */
  markCommand(state: EditorState, mark: 'emph' | 'textbf'): Command | null {
    const { from, to } = state.selection;
    const x = locate(this.model, state.doc, from);
    const y = locate(this.model, state.doc, to);
    if (!x || !y || x.block < 0 || x.contentStart !== y.contentStart || from === to) return null;
    const e = emphEdit(x.text, x.pieces, x.off, y.off, mark);
    // A selection can end between the halves of an emoji (the editor counts UTF-16 units); the
    // shared text would turn the cut half into U+FFFD on one replica only.
    const src = this.model.parsed.src;
    if (!e || inPair(src, x.base + e.from) || inPair(src, x.base + e.to)) return null;
    const rel = (i: number) => Y.createRelativePositionFromTypeIndex(this.ytext, x.base + i);
    // Taking a mark off puts bare words where a command was: keep them out of a command name
    // before them and keep the space after one (a wrap starts with \ and ends with }, so it is unchanged).
    const at = x.base + e.from;
    const lead = guard(src.slice(0, at), e.insert);
    const trail = guard(src.slice(0, at) + lead + e.insert, src[x.base + e.to] ?? '');
    return {
      key: crypto.randomUUID(),
      from: rel(e.from),
      to: rel(e.to),
      expected: x.text.slice(e.from, e.to),
      replacement: lead + e.insert + trail,
    };
  }

  /**
   * The source text of the selection, exactly as written, or null if it cannot travel on its own:
   * nothing is selected, an end is not in running text, an end splits a group (half of an
   * `\\emph`), or the stretch would not stand alone (see pasteable). Paragraph breaks and
   * whole blocks between the ends come as they are in the source.
   */
  sourceOf(state: EditorState): string | null {
    const span = this.sourceSpan(state);
    return span && textOf(this.ytext).slice(span.a, span.b);
  }

  /** Where `sourceOf` reads: the stretch of the file's text the selection stands for. */
  sourceSpan(state: EditorState): { a: number; b: number } | null {
    const { from, to } = state.selection;
    if (from === to) return null;
    const x = locate(this.model, state.doc, from);
    const y = locate(this.model, state.doc, to);
    const src = textOf(this.ytext);
    if (!x || !y || x.block < 0 || y.block < x.block || src !== this.model.parsed.src) return null;
    let a = toSrc(this.model, state.doc, from, 1);
    let b = toSrc(this.model, state.doc, to, -1);
    // From one block into another, a heading or list selected from its very start, or to its
    // very end, comes whole, with its command; one the selection only reaches the start of is
    // left out. These are the stretches a deletion of the same selection takes (see acrossBlocks in translate.ts).
    if (y.block > x.block) {
      const $f = state.doc.resolve(from);
      const $t = state.doc.resolve(to);
      const blocks = this.model.blocks;
      const first = !$f.parentOffset && ($f.depth === 1 || $f.index(1) === 0);
      if (first && blocks[x.block].body.kind !== 'para') a = blocks[x.block].start;
      if (blocks[y.block].body.kind !== 'para') {
        const last =
          $t.parentOffset === $t.parent.content.size &&
          ($t.depth === 1 || $t.index(1) === $t.node(1).childCount - 1);
        const start = !$t.parentOffset && ($t.depth === 1 || $t.index(1) === 0);
        const prev = blocks[y.block - 1];
        if (last && $t.parent.content.size)
          b = blocks[y.block].start + blocks[y.block].body.text.length;
        else if (start) b = prev.start + prev.body.text.length;
      }
    }
    if (b <= a || inPair(src, a) || inPair(src, b)) return null;
    // Every group opened inside the stretch is closed inside it, and the other way round.
    let depth = 0;
    for (let k = x.block; k <= y.block; k++) {
      const { start, body } = this.model.blocks[k];
      const runs =
        body.kind === 'list'
          ? body.items.map((it) => it.pieces)
          : 'pieces' in body
            ? [body.pieces]
            : [];
      for (const pieces of runs)
        for (const p of pieces) {
          if (start + p.s < a || start + p.e > b) continue;
          if (p.k === 'open') depth++;
          else if (p.k === 'close' && --depth < 0) return null;
        }
    }
    return depth === 0 && pasteable(src.slice(a, b)) ? { a, b } : null;
  }

  /**
   * Whether the selection may be cut: its source can travel as LaTeX (sourceOf), or it lies in
   * paragraphs only, where the words alone are what there is to lose. A stretch with a formula
   * block, a figure, a heading or a list in it that cannot travel as LaTeX would be deleted with
   * only its words on the clipboard.
   */
  mayCut(state: EditorState): boolean {
    if (this.sourceOf(state) !== null) return true;
    const { $from, $to } = state.selection;
    for (let k = $from.index(0); k <= Math.min($to.index(0), state.doc.childCount - 1); k++)
      if (state.doc.child(k).type.name !== 'paragraph') return $from.index(0) === $to.index(0);
    return true;
  }

  /**
   * What kind of block the caret is at the top level of: 'para' (an ordinary paragraph), 'item'
   * (a list item), or null if it is inside a group (`\\emph{...}`), in a heading, caption or raw
   * block, not in running text, or in a paragraph not yet in the source. Block-level LaTeX (a
   * blank line, a heading, a list, an `\\item`) can only be put where this is not null.
   */
  blockPlace(state: EditorState): 'para' | 'item' | null {
    const spot = locate(this.model, state.doc, state.selection.to);
    if (!spot || spot.block < 0) return null;
    const kind = this.model.blocks[spot.block].body.kind;
    if (kind !== 'para' && kind !== 'list') return null;
    const i = toSrc(this.model, state.doc, state.selection.to, -1) - spot.base;
    let depth = 0;
    for (const p of spot.pieces) {
      if (p.e > i) break;
      if (p.k === 'open') depth++;
      else if (p.k === 'close') depth--;
    }
    if (depth !== 0) return null;
    return kind === 'list' ? 'item' : 'para';
  }

  /** Whether `latex` (copied from a paper) can go where the caret is as LaTeX (see needs). */
  accepts(state: EditorState, latex: string): boolean {
    const need = needs(latex);
    const place = this.blockPlace(state);
    return need === 'item' ? place === 'item' : need === 'block' ? place !== null : true;
  }

  /** Whether replacing the selection would delete a protected macro definition or block. */
  protectsSelection(state: EditorState): boolean {
    const { selection, doc } = state;
    if (selection.empty) return false;
    const span = this.sourceSpan(state);
    if (span) return hasProtectedSource(this.model, span.a, span.b);
    if (selection instanceof NodeSelection && selection.node.isBlock) {
      const i = doc.resolve(selection.from).index(0);
      const { phantom, blocks } = this.model;
      if (phantom && i === phantom.index) return false;
      const blk = blocks[phantom && i > phantom.index ? i - 1 : i];
      return !!blk && hasProtectedSource(this.model, blk.start, blk.start + blk.body.text.length);
    }
    return hasProtectedSource(
      this.model,
      toSrc(this.model, doc, selection.from, 1),
      toSrc(this.model, doc, selection.to, -1),
    );
  }

  /**
   * Build the command that inserts LaTeX where the caret is (at the end of the selection, if
   * there is one), or null if the caret is not in running text. The place is fixed now: text
   * typed elsewhere before the command runs does not move it. With `over`, a selection that
   * stands for a stretch of the text (`sourceSpan`) is the place: the command replaces it, and
   * names it as the text it expects (G1-F21). Any other selection is as it was: the caret's end.
   */
  insertCommand(
    state: EditorState,
    replacement: string,
    at?: number,
    over = false,
  ): Command | null {
    const spot = locate(this.model, state.doc, state.selection.to);
    // A paragraph just opened with Enter is not in the source yet: there is no place to name.
    if (!spot || spot.block < 0) return null;
    if (over && !state.selection.empty && at === undefined) {
      if (this.protectsSelection(state)) return null;
      const span = this.sourceSpan(state);
      if (span)
        return {
          key: crypto.randomUUID(),
          from: Y.createRelativePositionFromTypeIndex(this.ytext, span.a, -1),
          to: Y.createRelativePositionFromTypeIndex(this.ytext, span.b),
          expected: textOf(this.ytext).slice(span.a, span.b),
          replacement,
        };
    }
    const i = at ?? toSrc(this.model, state.doc, state.selection.to, -1);
    if (inPair(this.model.parsed.src, i)) return null;
    // One anchor on each side of the caret, so that if the text around it is deleted the
    // command can tell (see placeLost in packages/server). `to` is also where the caret goes
    // afterwards: it stands on the character after, which ends up after the insertion.
    return {
      key: crypto.randomUUID(),
      from: Y.createRelativePositionFromTypeIndex(this.ytext, i, -1),
      to: Y.createRelativePositionFromTypeIndex(this.ytext, i),
      expected: '',
      replacement,
    };
  }

  /**
   * Find the source span if it holds exactly the escaped text. A typed inline command may
   * have style marks and ligatures, which are read from its source. Dollars in typewriter
   * text remain literal.
   */
  private typed(
    state: EditorState,
    from: number,
    to: number,
    kind: 'inline' | 'formula' | 'plain',
  ) {
    const $from = state.doc.resolve(from);
    const $to = state.doc.resolve(to);
    if (from >= to || !$from.parent.isTextblock || !$from.sameParent($to)) return null;
    let words = '';
    let textOnly = true;
    let styled = false;
    $from.parent.content.cut($from.parentOffset, $to.parentOffset).forEach((n) => {
      styled ||= n.marks.length > 0;
      if (
        n.isText &&
        (kind === 'inline' ||
          !n.marks.some((mark) => kind === 'plain' || mark.type.name === 'texttt'))
      )
        words += n.text;
      else textOnly = false;
    });
    const spot = locate(this.model, state.doc, from);
    const src = textOf(this.ytext);
    if (!textOnly || !spot || spot.block < 0 || src !== this.model.parsed.src) return null;
    const a = toSrc(this.model, state.doc, from, 1);
    const b = toSrc(this.model, state.doc, to, -1);
    const encoded = src.slice(a, b);
    if (kind === 'inline') {
      words = unescapeTyping(encoded);
      if (typedArgumentHazard(words, styled || $from.parent.type.name === 'heading')) return null;
    }
    if (b <= a || encoded !== escape(words) || inPair(src, a) || inPair(src, b)) return null;
    return { a, b, src, words };
  }

  /**
   * Put LaTeX in place of text just typed, in one splice (the page's input rules: `$x^2$` made a
   * formula, `\\alpha` a command). The range must contain only escaped text from one text
   * block. The LaTeX is guarded as typed text is, and it is put there only if
   * the text around it is read as it was: nothing outside moves, and what is put in stays in the
   * block (as `rewriteCommand` asks of an atom). A `$` straight against another would make `$$`,
   * a display, and is refused. True once it is in; false, and nothing changed, otherwise. The
   * editor's own document follows the shared text: the caller puts the caret after it.
   */
  replaceTyped(
    state: EditorState,
    from: number,
    to: number,
    /** Omit to promote an inline command from the exact characters typed into the source. */
    latex?: string,
    /** `latex` is a style group's two ends (`\\emph{}`), which text typed next goes between. */
    group = false,
  ): boolean {
    const kind =
      latex === undefined
        ? 'inline'
        : latex.startsWith('$') && latex.endsWith('$')
          ? 'formula'
          : 'plain';
    const typed = this.typed(state, from, to, kind);
    if (!typed) return false;
    const { a, b, src, words } = typed;
    latex ??= words.replaceAll('\u00a0', '~');
    if (!latex) return false;
    if ((latex.startsWith('$') && src[a - 1] === '$') || (latex.endsWith('$') && src[b] === '$'))
      return false;
    const lead = guard(src.slice(0, a), latex);
    const trail = guard(src.slice(0, a) + lead + latex, src[b] ?? '');
    const replacement = lead + latex + trail;
    if (HALF.test(replacement)) return false;
    const text = src.slice(0, a) + replacement + src.slice(b);
    const old = this.model.parsed;
    const exact =
      kind === 'inline' ? { from: a + lead.length, to: a + lead.length + latex.length } : undefined;
    if (
      !containedTyped(old, reparse(old, text), a, b - a, replacement.length, group, exact) ||
      !containedTyped(
        old,
        parse(text, old.transparent, { ligatures: old.ligatures }),
        a,
        b - a,
        replacement.length,
        group,
        exact,
      )
    )
      return false;
    this.splice([{ from: a, to: b, insert: replacement }]);
    return true;
  }

  /**
   * `c` (from insertCommand) with `latex` as its replacement, guarded as typed text is: `{}` before
   * it where it would join a command name or become the argument of one (`[`, `*`), `{}` after it
   * where the text that follows would, and a line break before it where the place is in a comment.
   * Built against the text as it is now.
   */
  fillCommand(c: Command, latex: string): Command {
    const span = this.rangeOf(c);
    if (!span || !latex) return { ...c, replacement: latex };
    const src = textOf(this.ytext);
    const lead = guard(src.slice(0, span.from), latex);
    const trail = guard(src.slice(0, span.from) + lead + latex, src[span.to] ?? '');
    return { ...c, replacement: lead + latex + trail };
  }

  /** The stretch of the text a command replaces now (empty for an insert), or null if a place is gone. */
  private rangeOf(c: Command): { from: number; to: number } | null {
    const doc = this.ytext.doc!;
    const from = Y.createAbsolutePositionFromRelativePosition(c.from, doc)?.index;
    const to = Y.createAbsolutePositionFromRelativePosition(c.to, doc)?.index;
    return from == null || to == null ? null : { from: Math.min(from, to), to };
  }

  /**
   * How many line breaks (0 to 2) a block put at `i` still needs before and after it to be
   * set apart by blank lines. Blank lines already there count: at the start or the end of a
   * paragraph they usually are; the start of the file needs none.
   */
  private padding(src: string, i: number): [number, number] {
    let before = 0;
    while (before < 2 && src[i - 1 - before] === '\n') before++;
    let after = 0;
    while (after < 2 && src[i + after] === '\n') after++;
    if (i === 0) before = 2;
    return [2 - before, 2 - after];
  }

  /**
   * Where the paragraph the caret is in ends in the source (after its last character, not the
   * blank space that follows), or null if the caret is not in an ordinary paragraph.
   */
  private paragraphEnd(state: EditorState): number | null {
    if (this.blockPlace(state) !== 'para') return null;
    const spot = locate(this.model, state.doc, state.selection.to);
    const body = spot && this.model.blocks[spot.block].body;
    if (!spot || !body || body.kind !== 'para') return null;
    const src = this.model.parsed.src;
    let end = spot.base + body.text.length;
    while (end > spot.base && /\s/.test(src[end - 1])) end--;
    return end >= toSrc(this.model, state.doc, state.selection.to, -1) ? end : null;
  }

  /**
   * Where what needs lines of its own goes when the place `i` of the source is in a heading
   * (`\\section{Method}`): after the heading, and after a `\\label` that follows it on the same
   * or the next line, which is the heading's. Null if `i` is not in a heading. Put at the caret
   * it was inside the braces of `\\section{...}`, and a table there stops the build (G1-INV).
   */
  private afterHeading(i: number): number | null {
    const { blocks, src } = this.model.parsed;
    const b = blocks.findLast((x) => x.start <= i);
    if (b?.body.kind !== 'heading' || i > b.start + b.body.text.length) return null;
    const end = b.start + b.body.text.length;
    const label = /^[ \t]*\n?[ \t]*\\label\{[^{}]*\}/.exec(src.slice(end));
    return end + (label ? label[0].length : 0);
  }

  /**
   * Where a block (a figure, a table) asked for at the caret goes instead of the caret's own
   * place: after the caret's paragraph, or after the heading the caret is in. Null where it goes
   * at the caret.
   */
  private blockEnd(state: EditorState): number | null {
    return (
      this.paragraphEnd(state) ??
      this.afterHeading(toSrc(this.model, state.doc, state.selection.to, -1))
    );
  }

  /**
   * Whether a float (a figure, a table) is put after the caret's paragraph or heading (see
   * floatCommand).
   */
  floatsAfter(state: EditorState): boolean {
    return this.blockEnd(state) !== null;
  }

  /**
   * The text of a float as `fillCommand` takes it for a command from `floatCommand`: put in
   * blank lines on both sides, with only the line breaks the text at the command's place does
   * not already give.
   */
  paddedFloat(c: Command, latex: string): string {
    const span = this.rangeOf(c);
    const bare = latex.replace(/^\n+|\n+$/g, '');
    if (!span) return bare;
    // What is replaced is gone: the blank lines are counted round the place it leaves.
    const src = textOf(this.ytext);
    const [before, after] = this.padding(src.slice(0, span.from) + src.slice(span.to), span.from);
    return '\n'.repeat(before) + bare + '\n'.repeat(after);
  }

  /**
   * Put LaTeX copied from a paper (`sourceOf`, on the clipboard as `LATEX_TYPE`) where the caret
   * is, in place of the selection if there is one, in one splice of the shared text: the commands
   * it holds come out as they were, byte for byte, and the page draws them as it drew them. The
   * LaTeX is guarded as typed text is (`{}` where it would join a command name before or after
   * it). Returns the place in the text just after what was put in, for the caller's caret; null,
   * and nothing changed, where it cannot go as LaTeX (the caret is not in running text, a block of
   * LaTeX needs a paragraph and there is none, the selection is not a stretch of its own, or
   * it would not stand alone: see `pasteable`). The caller then takes the words as it did.
   */
  pasteSource(state: EditorState, latex: string): number | null {
    if (!pasteable(latex) || HALF.test(latex) || !this.accepts(state, latex)) return null;
    const src = textOf(this.ytext);
    if (src !== this.model.parsed.src) return null;
    let a: number;
    let b: number;
    if (state.selection.empty) {
      const spot = locate(this.model, state.doc, state.selection.to);
      if (!spot || spot.block < 0) return null;
      a = b = toSrc(this.model, state.doc, state.selection.to, -1);
    } else {
      const span = this.sourceSpan(state);
      if (!span || hasProtectedSource(this.model, span.a, span.b)) return null;
      ({ a, b } = span);
    }
    if (inPair(src, a) || inPair(src, b)) return null;
    const lead = guard(src.slice(0, a), latex);
    const trail = guard(src.slice(0, a) + lead + latex, src[b] ?? '');
    this.splice([{ from: a, to: b, insert: lead + latex + trail }]);
    return a + lead.length + latex.length;
  }

  /**
   * Build the command that inserts a float (a figure or a table) for the caret at `state`. In an
   * ordinary paragraph it goes after the paragraph's last character, in blank lines on both sides
   * (as a heading is), so that it does not split the sentence from what follows it. In a heading
   * it goes after the heading (`afterHeading`), never inside its braces. Anywhere else it is put
   * where the caret is, as insertCommand does.
   */
  floatCommand(state: EditorState, latex: string): Command | null {
    const end = this.blockEnd(state);
    if (end === null) return this.insertCommand(state, latex);
    const c = this.insertCommand(state, '', end);
    return c && { ...c, replacement: this.paddedFloat(c, latex) };
  }

  /**
   * Build the command that inserts a sectioning command, with `title` as its argument, where the
   * caret is, or null if the caret is not in an ordinary paragraph (a list item, a heading, a
   * caption or other raw LaTeX, the preamble and a paragraph not yet in the source are all
   * refused). The paragraph is split there. Only as many line breaks are added as are needed to
   * give the heading blank lines on both sides, so no run of three is ever made. `title` must be
   * valid as the argument of a command: the caller checks it.
   */
  headingCommand(
    state: EditorState,
    level: 'section' | 'subsection' | 'subsubsection',
    title: string,
  ): Command | null {
    if (this.blockPlace(state) !== 'para') return null;
    const src = this.model.parsed.src;
    const i = toSrc(this.model, state.doc, state.selection.to, -1);
    const [before, after] = this.padding(src, i);
    const latex = '\n'.repeat(before) + `\\${level}{${title}}` + '\n'.repeat(after);
    return this.insertCommand(state, latex);
  }

  /**
   * Build the command that inserts an empty bulleted (or, `ordered`, numbered) list of one item
   * where the caret is, or null where headingCommand refuses (only an ordinary paragraph takes
   * one). It is put in blank lines on both sides as a heading is. The caller puts the caret
   * after `\item `, inside the empty item.
   */
  listCommand(state: EditorState, ordered: boolean): Command | null {
    if (this.blockPlace(state) !== 'para') return null;
    const i = toSrc(this.model, state.doc, state.selection.to, -1);
    const [before, after] = this.padding(this.model.parsed.src, i);
    const env = ordered ? 'enumerate' : 'itemize';
    const latex =
      '\n'.repeat(before) + `\\begin{${env}}\n\\item \n\\end{${env}}` + '\n'.repeat(after);
    return this.insertCommand(state, latex);
  }

  /**
   * Build the command that replaces the source of the atom at `pos` (a formula, a reference, a
   * block of raw LaTeX), or null if there is no atom there. With `part`, only that stretch of
   * the atom's source is replaced (one cell of a table, say), and only that stretch has to be
   * as it was: a change to another part of the same atom does not get in the way.
   */
  atomCommand(
    state: EditorState,
    pos: number,
    replacement: string,
    part?: { at: number; end: number },
  ): Command | null {
    const node = state.doc.nodeAt(pos);
    const src: unknown = node?.attrs.src;
    if (!node?.isAtom || typeof src !== 'string' || !src) return null;
    let from: number;
    if (node.isInline) from = toSrc(this.model, state.doc, pos, 1);
    else {
      // A block's text may carry the blank lines around the atom's own source.
      const i = state.doc.resolve(pos).index(0);
      const block =
        this.model.blocks[this.model.phantom && i > this.model.phantom.index ? i - 1 : i];
      const within = block ? block.body.text.indexOf(src) : -1;
      if (within < 0) return null;
      from = block.start + within;
    }
    // The model must agree with the text about where the atom is, or nothing is built.
    if (textOf(this.ytext).slice(from, from + src.length) !== src) return null;
    const [start, end] = part ? [part.at, part.end] : [0, src.length];
    if (start < 0 || end < start || end > src.length) return null;
    // An empty part is an insertion: its `from` holds the character before, as insertCommand's does.
    const rel = (i: number, assoc = 0) =>
      Y.createRelativePositionFromTypeIndex(this.ytext, i, assoc);
    return {
      key: crypto.randomUUID(),
      from: rel(from + start, start === end ? -1 : 0),
      to: rel(from + end),
      expected: src.slice(start, end),
      replacement,
    };
  }

  /**
   * The source of the top-level blocks `first` to `last` of the visual document (by index), from
   * the start of the one to the end of the other's own text (a theorem: its `\\begin` block to its
   * `\\end`), as the model has it, or null where it has no such blocks.
   */
  spanOf(first: number, last: number): { from: number; to: number; text: string } | null {
    const { blocks, phantom } = this.model;
    if (phantom && (first === phantom.index || last === phantom.index)) return null;
    const at = (i: number) => blocks[phantom && i > phantom.index ? i - 1 : i];
    const a = at(first);
    const b = at(last);
    if (!a || !b || last < first) return null;
    const from = a.start;
    const to = b.start + b.body.text.trimEnd().length;
    return { from, to, text: this.model.parsed.src.slice(from, to) };
  }

  /**
   * Build the command that puts `replacement` in place of the source of top-level blocks `first` to
   * `last` (`spanOf`), or null. It names the text it replaces, so a change to any of it meanwhile
   * is refused.
   */
  spanCommand(first: number, last: number, replacement: string): Command | null {
    const span = this.spanOf(first, last);
    if (!span || textOf(this.ytext) !== this.model.parsed.src) return null;
    const rel = (i: number) => Y.createRelativePositionFromTypeIndex(this.ytext, i);
    return {
      key: crypto.randomUUID(),
      from: rel(span.from),
      to: rel(span.to),
      expected: span.text,
      replacement,
    };
  }

  /**
   * Put `replacement` in place of what the command names, an inline atom, if the text around it
   * would still be read as it was: nothing outside it changes, and what it is replaced with
   * stays in the same paragraph or list item. 'spills' if not; 'conflict' if the atom's text
   * has changed since the command was built.
   */
  rewriteCommand(c: Command, replacement: string): Command | 'conflict' | 'spills' {
    const doc = this.ytext.doc!;
    const from = Y.createAbsolutePositionFromRelativePosition(c.from, doc)?.index;
    const to = Y.createAbsolutePositionFromRelativePosition(c.to, doc)?.index;
    const src = this.model.parsed.src;
    if (
      from == null ||
      to == null ||
      src !== textOf(this.ytext) ||
      src.slice(from, to) !== c.expected
    )
      return 'conflict';
    // Half of an emoji, before or after, cannot be put back as it was: the shared text would
    // turn it into U+FFFD.
    if (HALF.test(replacement) || HALF.test(src.slice(from, to))) return 'spills';
    const text = src.slice(0, from) + replacement + src.slice(to);
    const old = this.model.parsed;
    // The visual document is built from the incremental parse, so both it and a full parse must
    // agree that nothing around the atom moved.
    return contained(old, reparse(old, text), from, to - from, replacement.length) &&
      contained(
        old,
        parse(text, old.transparent, { ligatures: old.ligatures }),
        from,
        to - from,
        replacement.length,
      )
      ? { ...c, key: crypto.randomUUID(), replacement, contained: true, ...this.proseOf() }
      : 'spills';
  }

  /**
   * `c` (from insertCommand) filled with a formula typed into the Insert window, `latex`: 'spills'
   * if it would not stand alone (an unclosed brace, a blank line, a % that runs off its end) or
   * would change how the text around it, or a formula's own block, is read; 'conflict' if the
   * place is gone or the model is behind the text.
   */
  formulaCommand(c: Command, latex: string): Command | 'conflict' | 'spills' {
    const span = this.rangeOf(c);
    const src = textOf(this.ytext);
    if (!span || src !== this.model.parsed.src) return 'conflict';
    const at = span.from;
    const body = latex.trim();
    if (!formulaText(body) || HALF.test(body)) return 'spills';
    // A display asked for with the caret in a heading: on lines of its own after the heading, as
    // a float is, never inside `\\section{...}` (G1-INV). The command names that place instead.
    const below = /^(\\\[|\$\$|\\begin\{)/.test(body) ? this.afterHeading(at) : null;
    if (below !== null) {
      const moved: Command = {
        ...c,
        key: crypto.randomUUID(),
        from: Y.createRelativePositionFromTypeIndex(this.ytext, below, -1),
        to: Y.createRelativePositionFromTypeIndex(this.ytext, below),
        expected: '',
      };
      return { ...moved, replacement: this.paddedFloat(moved, body) };
    }
    // A stand-in of the same shape, to find out where the formula would sit.
    // (A display of more than one line goes in as `align`, G1-F25: its stand-in is an `align`.)
    const env = /^\\begin\{(equation|align)\}/.exec(body)?.[1];
    const plain = env ? `\\begin{${env}}\n  x\n\\end{${env}}` : '$x$';
    const put = (inner: string) => {
      const whole = latex.replace(body, () => inner);
      const filled = this.fillCommand(c, whole).replacement;
      const from = at + filled.indexOf(whole) + whole.indexOf(inner);
      return { filled, text: src.slice(0, at) + filled + src.slice(span.to), from };
    };
    const a = put(plain);
    const b = put(body);
    const t = this.model.parsed.transparent;
    const base = parse(a.text, t, { ligatures: this.model.parsed.ligatures });
    // Where even a trivial formula is not a block of its own (a list item, a heading), only the
    // text check above applies.
    const one = contained(base, base, a.from, plain.length, plain.length);
    const ok =
      !one ||
      (a.from === b.from &&
        contained(
          base,
          parse(b.text, t, { ligatures: base.ligatures }),
          a.from,
          plain.length,
          body.length,
        ) &&
        contained(base, reparse(base, b.text), a.from, plain.length, body.length));
    return ok ? { ...c, key: crypto.randomUUID(), replacement: b.filled } : 'spills';
  }

  /**
   * `c` (from insertCommand) filled with a footnote that says `text` (words, or LaTeX that is
   * running text): 'spills' unless `\\footnote{text}` is read as one footnote where it stands,
   * in the paragraph or list item it was put in, with everything around it read as before;
   * 'heading' in a heading's title, where a footnote stops the build; 'conflict' if the place is
   * gone or the model is behind the text.
   */
  footnoteCommand(c: Command, text: string): Command | 'conflict' | 'spills' | 'heading' {
    const at = Y.createAbsolutePositionFromRelativePosition(c.to, this.ytext.doc!)?.index;
    const src = textOf(this.ytext);
    if (at == null || src !== this.model.parsed.src) return 'conflict';
    const latex = `\\footnote{${text}}`;
    // One group of running text: a list, a heading or a display in a footnote is for the source.
    if (!captionText(text) || HALF.test(text) || inPair(src, at) || needs(latex) !== 'inline')
      return 'spills';
    // A stand-in of the same shape, to find out how a footnote is read at this place.
    const plain = '\\footnote{x}';
    const put = (whole: string) => {
      const filled = this.fillCommand(c, whole).replacement;
      return {
        filled,
        text: src.slice(0, at) + filled + src.slice(at),
        from: at + filled.indexOf(whole),
      };
    };
    const a = put(plain);
    const b = put(latex);
    const t = this.model.parsed.transparent;
    const base = parse(a.text, t, { ligatures: this.model.parsed.ligatures });
    if (base.blocks.findLast((x) => x.start <= a.from)?.body.kind === 'heading') return 'heading';
    const ok =
      a.from === b.from &&
      contained(base, base, a.from, plain.length, plain.length) &&
      contained(
        base,
        parse(b.text, t, { ligatures: base.ligatures }),
        a.from,
        plain.length,
        latex.length,
      ) &&
      contained(base, reparse(base, b.text), a.from, plain.length, latex.length);
    return ok ? { ...c, key: crypto.randomUUID(), replacement: b.filled } : 'spills';
  }

  /** The model's own transparent names beyond the default, for a command to carry. */
  private proseOf(): { prose?: string[] } {
    const extra = [...this.model.parsed.transparent].filter((n) => !DEFAULT_TRANSPARENT.has(n));
    return extra.length ? { prose: extra.sort() } : {};
  }

  /**
   * Apply a command against the text as it is now. Stands in for the server's command path.
   * shortcut: keeps keys in memory. The server's version (runCommand in packages/server) makes the
   * same comparison and stores keys durably.
   */
  applyCommand(c: Command): CommandResult {
    if (this.seen.has(c.key)) return 'duplicate';
    const doc = this.ytext.doc!;
    const from = Y.createAbsolutePositionFromRelativePosition(c.from, doc)?.index;
    const to = Y.createAbsolutePositionFromRelativePosition(c.to, doc)?.index;
    if (from == null || to == null || textOf(this.ytext).slice(from, to) !== c.expected)
      return 'conflict';
    // Never cut an emoji in two: the shared text would turn the half into U+FFFD for others.
    const now = textOf(this.ytext);
    if (inPair(now, from) || inPair(now, to) || HALF.test(c.replacement)) return 'conflict';
    // shortcut: a local copy of placeLost (packages/server/src/commands.ts), which this package
    // cannot import without a circular dependency. Same rule: an insertion is refused if the
    // character either anchor holds on to is deleted. No anchor item (file start or end) is never lost.
    if (c.expected === '') {
      const deleted = Y.createDeleteSetFromStructStore(doc.store);
      for (const a of [c.from, c.to]) {
        const item = a.item;
        if (item !== null && Y.isDeleted(deleted, item)) return 'conflict';
      }
    }
    // shortcut: same check as runCommand's, with the set the model holds.
    if (
      c.contained &&
      !containedNear(
        textOf(this.ytext),
        from,
        to - from,
        c.replacement,
        this.model.parsed.transparent,
      )
    )
      return 'conflict';
    this.seen.add(c.key);
    this.splice([{ from, to, insert: c.replacement }]);
    return 'applied';
  }
}

/**
 * How far from each end a change to the shared text left it as it was, from the change's delta
 * (Yjs: runs of `retain`, `delete` and `insert`, in the old text's order, the last run of `retain`
 * left out). Null where the delta is not of a text `before` long that became one `after` long:
 * the model was not of the text the change was made to, or the change put in something other
 * than text. Then the reparse compares the texts whole, as it did before.
 *
 * One character less at each end than the delta says: a change that cuts a pair of surrogates
 * (an emoji) in two makes Yjs turn each half into U+FFFD, the one before the change too, and the
 * delta does not say so. A change by anyone: the editors here never cut a pair, but another
 * client can.
 */
export function unchangedOf(
  delta: readonly { retain?: number; delete?: number; insert?: unknown }[],
  before: number,
  after: number,
): Unchanged | null {
  let same = 0;
  /** Characters of the old text the delta has gone past, and up to the end of its last change. */
  let used = 0;
  let end = 0;
  let net = 0;
  for (let i = 0; i < delta.length; i++) {
    const op = delta[i];
    if (op.retain !== undefined) {
      if (i === 0) same = op.retain;
      used += op.retain;
    } else if (op.delete !== undefined) {
      used += op.delete;
      net -= op.delete;
      end = used;
    } else if (typeof op.insert === 'string') {
      net += op.insert.length;
      end = used;
    } else return null;
  }
  if (used > before || before + net !== after) return null;
  return { same: Math.max(0, same - 1), tail: Math.max(0, before - end - 1) };
}
