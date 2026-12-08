// Pages feature: theorems and proofs drawn as the paper prints them (P32; nodes/theorem.ts says
// what is drawn, and from what). This file draws them and answers their keys:
//
// - The layout: the `\begin` and `\end` blocks print nothing (`unprinted`); the body's paragraphs
//   are set in the body's face, the first one's first line made narrower by the head (`role`).
// - The head is a widget at the start of the first paragraph, measured as drawn. It is not in the
//   text: it is never typed in, selected as source, or written into the file. A click on its
//   optional name ("(Zorn)") opens the name in a field over it: what is typed there is saved in
//   the brackets and nowhere else, as one command. A click on the rest of the head opens the
//   `\begin` line's LaTeX (the head is the `\begin` line's drawing), saved as one command too.
// - A proof's end mark is a widget at the end of its last paragraph, at the right of its line.
// - Enter inside adds a paragraph inside (the editor's own split; the bridge writes it before the
//   `\end`). Enter in the empty paragraph that ends a body, one Enter after the last words, leaves
//   it: the paragraph goes after the `\end`, the caret with it (DESIGN 3.2).
// - The head goes only with the whole: Backspace at the body's start would take the `\begin`
//   line, and is refused (erase.ts, `atom`).
// - A screen reader hears each theorem as a group named by its head, which holds its blocks
//   (`aria-owns`), and a proof's end as "end of proof".
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { numbers, onNumbers } from '../../numbers';
import { countedOf } from '../counted';
import type { BlockRole, PagesFeature } from '../feature';
import { type Mini, miniEditor } from '../mini-editor';
import { COMMENT_HIDES, commentHides, refusedBlock } from '../nodes/hardview';
import type { Numbered } from '../numbers';
import { unprintedOf } from '../pageone';
import { escapedWords, escapePercents } from '../percent';
import { closesTheorem, opens, theoremsOf } from '../regions';
import type { Face } from '../styles';
import {
  defaultKind,
  facesOf,
  faceCss,
  type Head,
  HEAD_CLASS,
  headName,
  headOf,
  type TheoremPiece,
  THEOREM_CSS,
  theoremsIn,
  theoremTitles,
  type ThmFaces,
} from '../nodes/theorem';

/** How long the text rests before its theorems are counted again (milliseconds). */
const REST = 60;

/** The body's face where the paper's look is not known yet: the galley's own. */
const GALLEY_FACE: Face = {
  family: 'var(--pages-font-body,var(--pw-font-serif)),serif',
  weight: 400,
  style: 'normal',
  smallCaps: false,
  mono: false,
  exact: false,
};

/** A theorem of the document being drawn: its blocks, its head and how it is set. */
type Drawn = TheoremPiece & {
  head: Head;
  faces: ThmFaces;
  /** Its first paragraph, which the head starts, by index; -1 when it starts otherwise. */
  headPara: number;
  /** Its last paragraph, which a proof's end mark ends, by index; -1 when it ends otherwise. */
  lastPara: number;
  /** Room the head takes on the first line: its indent, its words and the space after them. */
  lead: number;
  proof: boolean;
};

/** What is drawn of one document. */
type Info = {
  theorems: Drawn[];
  roles: Map<PMNode, BlockRole>;
  /** The theorem each body block is in (the innermost). */
  owner: Map<number, Drawn>;
};

/** A block that prints nothing and takes no room: a `\label`, a comment. */
const quiet = (node: PMNode) => {
  const k = unprintedOf(node);
  return k === 'label' || k === 'comment';
};

export const theorems: PagesFeature = {
  name: 'theorems',
  mount(env) {
    const { frame: f, source, opts } = env;
    const FILE = source.path ?? 'main.tex';
    const names = theoremsOf(source.prose);
    const learned = opts.styles?.theorems ?? {};
    const bodyFace = opts.styles?.body.face ?? GALLEY_FACE;
    const style = document.createElement('style');
    style.nonce = opts.nonce;
    style.textContent = THEOREM_CSS;
    document.head.append(style);
    /** A name for this view's ids: the groups own their blocks by id. */
    const uid = `pg-thm-${Math.random().toString(36).slice(2, 8)}`;

    // ---- the numbers, counted from the text as a heading's are (headings.ts) -----------------
    let numbered: Numbered | null = null;
    let titles = new Map<string, string>();
    let version = 0;
    /** The length of the text when it was counted: an edit that changes it moves the offsets. */
    let countedAt = -1;
    const count = () => {
      numbered = countedOf(source.ytext, FILE, numbers().labels);
      titles = theoremTitles(source.ytext.toString().slice(0, 20_000));
      countedAt = source.ytext.length;
      version++;
    };
    /**
     * The number of the theorem whose `\begin` block is block `i`, as the text counts it. Between
     * an edit and the count after it (REST) the offsets counted are behind the text: the number
     * is the one drawn before, so a theorem below a word typed keeps its number meanwhile.
     */
    const had = new WeakMap<PMNode, string | null>();
    const numberOf = (doc: PMNode, i: number): string | null => {
      const node = doc.child(i);
      const span = env.bridge.spanOf(i, i);
      if (!span || span.text !== node.attrs.src) return had.get(node) ?? null;
      if (!numbered) count();
      if (countedAt !== source.ytext.length && had.has(node)) return had.get(node)!;
      const item = numbered!.items.find(
        (it) =>
          it.kind === 'theorem' &&
          it.file === FILE &&
          it.at >= span.from &&
          it.at < span.from + span.text.length,
      );
      const n = item?.number ?? null;
      had.set(node, n);
      return n;
    };

    // ---- the head's width, measured as it is drawn ---------------------------------------------
    const ruler = document.createElement('div');
    ruler.className = 'pg-galley pg-probe';
    ruler.setAttribute('aria-hidden', 'true');
    const widths = new Map<string, number>();
    const widthOf = (head: Head, faces: ThmFaces, gapPx: number | null) => {
      const k = `${env.version()}|${JSON.stringify(head)}|${JSON.stringify(faces)}|${gapPx}`;
      let w = widths.get(k);
      if (w === undefined) {
        // In the page only while it measures, as the galley's own probe is (view.ts): a second
        // galley left in it is one too many for whatever looks for the galley.
        env.root.append(ruler);
        ruler.replaceChildren(headDom(head, faces));
        const el = ruler.firstElementChild as HTMLElement;
        el.style.width = 'auto';
        w = el.getBoundingClientRect().width;
        // The space after the head: the build's, else a word space in the head's face.
        const space = document.createElement('span');
        space.style.cssText = faceCss(faces.head);
        space.textContent = ' ';
        ruler.replaceChildren(space);
        w += gapPx ?? space.getBoundingClientRect().width;
        ruler.replaceChildren();
        ruler.remove();
        widths.set(k, w);
        if (widths.size > 200) widths.delete(widths.keys().next().value!);
      }
      return w;
    };

    // ---- what is drawn of a document -----------------------------------------------------------
    const infos = new WeakMap<PMNode, { v: number; fv: number; info: Info }>();
    const infoOf = (doc: PMNode): Info => {
      const was = infos.get(doc);
      if (was && was.v === version && was.fv === env.version()) return was.info;
      const out: Drawn[] = [];
      const roles = new Map<PMNode, BlockRole>();
      const owner = new Map<number, Drawn>();
      for (const t of theoremsIn(doc, names)) {
        const look = learned[t.env];
        const faces = facesOf(t.env, look, bodyFace);
        const head = headOf(t, numberOf(doc, t.first), look, titles.get(t.env));
        const isPara = (i: number) =>
          i > t.first && i < t.last && doc.child(i).type.name === 'paragraph';
        // A `\label` or a comment between the `\begin` and the first words (`\begin{lemma}
        // \label{l}`) prints nothing: the head is still at the start of the first paragraph.
        let a = t.first + 1;
        while (a < t.last && quiet(doc.child(a))) a++;
        let z = t.last - 1;
        while (z > t.first && quiet(doc.child(z))) z--;
        const proof = defaultKind(t.env) === 'proof';
        const d: Drawn = {
          ...t,
          head,
          faces,
          headPara: isPara(a) ? a : -1,
          lastPara: isPara(z) ? z : -1,
          lead: (look?.indent ?? 0) + widthOf(head, faces, look?.gap ?? null),
          proof,
        };
        out.push(d);
        for (let i = t.first + 1; i < t.last; i++) owner.set(i, d);
      }
      // Nested theorems are later in the list: their blocks are theirs.
      for (const d of out) {
        roles.set(
          doc.child(d.first),
          d.headPara < 0 ? { kind: 'box', height: f.lineH } : { kind: 'unprinted' },
        );
        roles.set(
          doc.child(d.last),
          d.proof && d.lastPara < 0 ? { kind: 'box', height: f.lineH } : { kind: 'unprinted' },
        );
      }
      for (const [i, d] of owner) {
        const node = doc.child(i);
        if (node.type.name !== 'paragraph') continue;
        const italic = d.faces.body.style === 'italic';
        const first = i === d.headPara;
        if (!first && !italic) continue;
        const prev = doc.child(i - 1);
        roles.set(node, {
          kind: 'text',
          style: {
            tag: italic ? 'thm-it' : 'p',
            lineH: f.lineH,
            left: 0,
            right: 0,
            indent: first ? d.lead : prev.type.name === 'math_block' ? 0 : f.indent,
          },
        });
      }
      const info = { theorems: out, roles, owner };
      infos.set(doc, { v: version, fv: env.version(), info });
      return info;
    };
    let current: Info | null = null;

    // ---- the fields of the head: its name, and its `\begin` line -------------------------------
    let field: { mini: Mini; host: HTMLElement; begin: PMNode } | null = null;
    const close = () => {
      if (!field) return;
      field.mini.destroy();
      field = null;
    };
    /** The theorem whose head is drawn in `el` (a head widget), in the document now. */
    const theoremAt = (view: EditorView, el: HTMLElement) => {
      let pos: number;
      try {
        pos = view.posAtDOM(el, 0);
      } catch {
        return null;
      }
      const doc = view.state.doc;
      const i = doc.resolve(pos).index(0);
      const d = infoOf(doc).theorems.find((t) => t.headPara === i || t.first === i);
      return d ? { d, pos: startOf(doc, d.first) } : null;
    };
    const open = (view: EditorView, el: HTMLElement, which: 'note' | 'begin') => {
      const found = theoremAt(view, el);
      if (!found) return;
      const { d } = found;
      const begin = view.state.doc.child(d.first);
      const src = String(begin.attrs.src ?? '');
      const note = which === 'note' ? d.note : null;
      if (which === 'note' && !note) return;
      close();
      const named = headName(d.head);
      const base = note ? note.text : src;
      const mini = miniEditor({
        label: note ? `Name of ${d.head.label}` : `LaTeX of ${named}`,
        value: base,
        multiline: !note,
        readOnly: !env.editable() || !source.run,
        onInput: () => fit(),
        onExit: (how) => void leave(how),
      });
      mini.dom.classList.add('pg-thm-field');
      const host = el;
      const target = note ? (el.querySelector('.pg-thm-note') as HTMLElement | null) : null;
      const fit = () => {
        const rows = mini.value().split('\n').length;
        mini.dom.style.height = `${rows * f.lineH}px`;
        mini.dom.style.width = note
          ? `${Math.max(target?.offsetWidth ?? 0, 8 * f.size, (mini.value().length + 2) * 0.62 * f.size)}px`
          : `${Math.max(f.colW, 8 * f.size)}px`;
      };
      mini.dom.style.left = `${target?.offsetLeft ?? 0}px`;
      mini.dom.style.top = '0px';
      host.append(mini.dom);
      field = { mini, host, begin };
      fit();
      env.source.say?.(
        note ? `Editing the name of ${d.head.label}.` : `Editing LaTeX of ${named}.`,
      );
      mini.focus(note ? 'end' : 'start');
      /**
       * Save what was typed, as the picture of a block saves its LaTeX (hardview.ts `commit`): a
       * bare `%` taken for a percent sign is written `\\%`; the `\\begin` line, read with its
       * `\\end`, stands alone and stays in its environment (`refusedBlock`); a comment it ends in
       * may not hide the words after it on its line (`commentHides`). Null once saved, else what
       * is wrong, in words.
       */
      const save = async (typed: string, i: number): Promise<string | null> => {
        const { text, lines } = escapePercents(typed);
        // A name stands in its brackets alone: no bracket, no blank line, braces in pairs.
        if (note && (/[\]\n]/.test(text) || !paired(text)))
          return 'A name cannot hold “]”, a line break or an unpaired brace.';
        const line = note ? src.slice(0, note.s) + text + src.slice(note.e) : text;
        const end = `\n\\end{${d.env}}`;
        const refused = refusedBlock(src + end, line + end);
        if (refused) return refused;
        const doc = view.state.doc;
        const c = env.bridge.atomCommand(
          view.state,
          startOf(doc, i),
          text,
          note ? { at: note.s, end: note.e } : undefined,
        );
        if (!c) return 'That has moved. Edit it in the source.';
        if (commentHides(text, c, env.bridge.ytext)) return COMMENT_HIDES;
        try {
          const r = await source.run!(c);
          if (r === 'conflict')
            return 'Someone changed this meanwhile. Look again, then try again.';
        } catch {
          return 'That edit could not be made. Check the connection and try again.';
        }
        if (lines.length) env.source.say?.(escapedWords(lines).trim());
        return null;
      };
      // Refused once: Escape then drops what was typed, as a picture's field does.
      let refused = false;
      const leave = async (how: string) => {
        const typed = mini.value();
        const i = indexOf(view.state.doc, begin);
        const dropping = how === 'escape' && refused;
        if (typed !== base && !dropping && i >= 0 && env.editable() && source.run) {
          const problem = await save(typed, i);
          // Not saved: what was typed stays in its field, to be fixed, or dropped with Escape.
          if (problem) {
            refused = true;
            env.source.say?.(problem);
            mini.stay();
            return;
          }
        }
        if (field?.mini === mini) close();
        if (how !== 'blur' && !view.isDestroyed) view.focus();
      };
    };

    // ---- drawing -----------------------------------------------------------------------------
    const draw = new Plugin({
      props: {
        decorations(state) {
          const doc = state.doc;
          const info = infoOf(doc);
          if (!info.theorems.length) return null;
          const out: Decoration[] = [];
          const starts: number[] = [];
          doc.forEach((_, pos) => void starts.push(pos));
          const id = (i: number) => `${uid}-${i}`;
          for (const d of info.theorems) {
            const name = headName(d.head);
            const own: number[] = [];
            for (let i = d.first + 1; i < d.last; i++) {
              const o = info.owner.get(i);
              // The blocks of a theorem inside it are its group's; its `\begin` is this one's.
              if (o === d || (o && o.first === i)) own.push(i);
            }
            out.push(
              Decoration.node(
                starts[d.first]!,
                starts[d.first]! + doc.child(d.first).nodeSize,
                {
                  role: 'group',
                  'aria-label': name,
                  'aria-owns': own.map(id).join(' '),
                },
                { head: d.headPara < 0 ? d : null },
              ),
            );
            for (const i of own) {
              const node = doc.child(i);
              const at = starts[i]!;
              const para = node.type.name === 'paragraph' && info.owner.get(i) === d;
              const italic = para && d.faces.body.style === 'italic';
              const role = info.roles.get(node);
              const flush = role?.kind === 'text' && role.style.indent === 0;
              const cls = [
                'pg-thm',
                italic ? 'pg-thm-it' : '',
                i === d.headPara ? 'pg-thm-first' : '',
                flush && i !== d.headPara ? 'pg-thm-ni' : '',
              ]
                .filter(Boolean)
                .join(' ');
              out.push(
                Decoration.node(
                  at,
                  at + node.nodeSize,
                  para ? { id: id(i), class: cls } : { id: id(i) },
                ),
              );
            }
            if (d.headPara >= 0) {
              const key = `${HEAD_CLASS}|${JSON.stringify(d.head)}|${d.lead}|${JSON.stringify(d.faces)}`;
              out.push(
                Decoration.widget(starts[d.headPara]! + 1, (view) => headWidget(view, d), {
                  side: -1,
                  key,
                  ignoreSelection: true,
                  stopEvent: () => true,
                }),
              );
            }
            if (d.proof && d.lastPara >= 0) {
              const end = starts[d.lastPara]! + doc.child(d.lastPara).nodeSize - 1;
              out.push(
                Decoration.widget(end, qedWidget, {
                  side: 1,
                  key: 'pg-thm-qed',
                  ignoreSelection: true,
                }),
              );
            }
          }
          return DecorationSet.create(doc, out);
        },
      },
    });
    /** The head as drawn at the start of a theorem's first line, its fields opened by a click. */
    const headWidget = (view: EditorView, d: Drawn) => {
      const el = headDom(d.head, d.faces);
      el.style.width = `${d.lead}px`;
      el.style.paddingLeft = `${learned[d.env]?.indent ?? 0}px`;
      el.style.boxSizing = 'border-box';
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest('.pg-thm-field')) return;
        e.preventDefault();
        const which = (e.target as HTMLElement).closest('.pg-thm-note') ? 'note' : 'begin';
        open(view, el, which);
      });
      return el;
    };

    // ---- when the text moves on --------------------------------------------------------------
    let timer = 0;
    let dead = false;
    const refresh = () => {
      if (dead) return;
      // A paper with no theorem has no head to draw again: the text is not counted for one (it is
      // counted when a theorem is drawn, `numberOf`), and nothing is laid out again.
      if (!theoremsIn(env.view().state.doc, names).length) {
        numbered = null;
        return;
      }
      // Laid out again only where a head changed: a number, or a `\newtheorem` title.
      const drawn = () => {
        const doc = env.view().state.doc;
        return JSON.stringify([
          [...titles],
          theoremsIn(doc, names).map((t) => numberOf(doc, t.first)),
        ]);
      };
      const was = drawn();
      count();
      if (drawn() !== was) env.relayout('rebreak');
    };
    const soon = () => {
      clearTimeout(timer);
      timer = window.setTimeout(refresh, REST);
    };
    const onText = () => soon();
    source.ytext.observe(onText);
    const offNumbers = onNumbers(soon);

    return {
      plugins: [draw],
      sharedNodeViews: {
        raw_block: (node, view) => {
          if (!opens(node, names) && !closesTheorem(node, names)) return undefined;
          const dom = document.createElement('div');
          dom.className = 'pw-atom pw-raw_block pg-thm-nil';
          dom.contentEditable = 'false';
          const paint = (decos: readonly Decoration[]) => {
            const d = decos.map((x) => x.spec?.head as Drawn | null).find(Boolean);
            dom.classList.toggle('pg-thm-line', !!d);
            dom.classList.toggle('pg-thm-nil', !d);
            dom.replaceChildren();
            if (d) dom.append(headWidget(view, d));
          };
          return {
            dom,
            update(next, decos) {
              if (next.type !== node.type || next.attrs.src !== node.attrs.src) return false;
              paint(decos);
              return true;
            },
            stopEvent: (e) =>
              e.type === 'mousedown' && !!(e.target as HTMLElement).closest?.(`.${HEAD_CLASS}`),
            ignoreMutation: () => true,
          };
        },
      },
      layout: {
        begin: (doc) => void (current = infoOf(doc)),
        role: (node) => current?.roles.get(node),
      },
      keys: {
        down(view, event) {
          if (
            event.key !== 'Enter' ||
            event.shiftKey ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey
          )
            return false;
          return leaveAtEnd(view, infoOf(view.state.doc));
        },
      },
      atom(node) {
        if (node.type.name !== 'raw_block') return undefined;
        const doc = env.view().state.doc;
        const d = infoOf(doc).theorems.find(
          (t) => doc.child(t.first) === node || doc.child(t.last) === node,
        );
        if (!d) return undefined;
        const what = doc.child(d.first) === node ? 'the head' : 'the end';
        const whole = headName(d.head);
        return { name: `${what} of ${whole}`, hidden: true, whole };
      },
      start() {
        count();
      },
      destroy() {
        dead = true;
        clearTimeout(timer);
        source.ytext.unobserve(onText);
        offNumbers();
        close();
        ruler.remove();
        style.remove();
      },
    };
  },
};

/** Where block `i` of a document starts. */
function startOf(doc: PMNode, i: number) {
  let pos = 0;
  for (let k = 0; k < i; k++) pos += doc.child(k).nodeSize;
  return pos;
}

/** The index of a top-level block, or -1. */
function indexOf(doc: PMNode, node: PMNode) {
  for (let i = 0; i < doc.childCount; i++) if (doc.child(i) === node) return i;
  return -1;
}

/** Whether every brace of a text is paired. */
function paired(s: string) {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\') i++;
    else if (s[i] === '{') depth++;
    else if (s[i] === '}' && --depth < 0) return false;
  }
  return depth === 0;
}

/** A head's DOM: its words and number, its name, its punctuation, each in its face. */
function headDom(head: Head, faces: ThmFaces): HTMLElement {
  const el = document.createElement('span');
  el.className = HEAD_CLASS;
  el.contentEditable = 'false';
  const part = (cls: string, text: string, face: Face) => {
    const s = document.createElement('span');
    s.className = cls;
    s.style.cssText = faceCss(face);
    s.textContent = text;
    return s;
  };
  el.append(part('pg-thm-label', head.label, faces.head));
  if (head.note) el.append(' ', part('pg-thm-note', head.note, faces.note));
  if (head.punct) el.append(part('pg-thm-punct', head.punct, faces.head));
  return el;
}

/** A proof's end mark: amsthm's open box, at the right of the last line. */
function qedWidget(): HTMLElement {
  const el = document.createElement('span');
  el.className = 'pg-thm-qed';
  el.contentEditable = 'false';
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', 'end of proof');
  return el;
}

/**
 * Enter in the empty paragraph that ends a theorem's body (the one an Enter after its last words
 * opened): the paragraph goes after the theorem's `\end`, and the caret with it. It is not in the
 * file (the bridge writes a paragraph only once something is typed in it), so nothing is written:
 * the caret leaves it, which takes it away, and a paragraph opens after the `\end` as Enter after
 * a block opens one. Whether the key was taken.
 */
function leaveAtEnd(view: EditorView, info: Info): boolean {
  const { state } = view;
  const $h = state.selection.$head;
  if (!state.selection.empty || $h.depth !== 1) return false;
  const para = $h.parent;
  if (para.type.name !== 'paragraph' || para.content.size) return false;
  const i = $h.index(0);
  // The last of its body, but for what prints nothing (a `\label`, a comment).
  const last = (t: Drawn) => {
    for (let k = i + 1; k < t.last; k++) if (!quiet(state.doc.child(k))) return false;
    return i > t.first && i < t.last;
  };
  const d = info.theorems.findLast(last);
  if (!d) return false;
  const end = state.doc.child(d.last);
  view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, startOf(state.doc, d.last))));
  const now = view.state.doc;
  const j = indexOf(now, end);
  if (j < 0) return true;
  const after = startOf(now, j) + end.nodeSize;
  const tr = view.state.tr.insert(after, now.type.schema.nodes.paragraph!.create());
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView());
  return true;
}
