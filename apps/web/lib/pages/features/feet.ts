// Pages feature: footnotes at the foot of their page (P15c; DESIGN 2.3, "Footnotes"). A footnote
// whose note is running text is set by the paginator at the foot of the page its mark is on, as
// TeX sets an insertion (packages/layout paginate.ts, `feet`): the page's text ends sooner by the
// note's room, and a long note may go on at the foot of the next page. This feature says how many
// lines each note has (`note`) and how the notes are set (`noteRules`), and draws the notes there
// (`.pg-fnl`, over the sheets, outside the editor): the rule, then each note in the class's
// `\footnotesize`, its mark in the box `\@makefntext` sets it in.
//
// - Where the build printed the note as the text has it now, its lines end where the PDF's do
//   (feet.ts `noteEnds`, from the lines hardview.ts reads at the note), on the slices the build set
//   them on; and where the page's text is where the build set it, each line is drawn at the PDF's
//   baseline.
// - Otherwise its lines are broken as TeX would, in the note's type (`noteTypeOf`), and stacked
//   below the page's last row: `\skip\footins`, then `\footnotesep` to the first baseline, then one
//   leading for each line.
//
// A press on a note opens it for typing where it is drawn (footnote.ts `openNote`: the editor P27
// opens under a mark is put over the note at the foot), with the caret where it was pressed.
// A note that is not running text (a list in it), and `\footnotetext` (ICML's affiliation notice
// is one), are still drawn as the build's picture of them (nodes/hardview.ts), and keep their room
// as before. The rule is drawn once a column, above its first note, text or picture
// (`footPictures`), as TeX draws `\footnoterule`: before, it was drawn above the first note drawn
// as text, which put it through the last line of ICML's notice above that note. A class whose
// `\footnoterule` is empty (IEEEtran, feet.ts `ruledFeet`) has none.
import type { NotePart } from '@paperweave/layout';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { sliceOf } from '../anchors';
import type { PagesFeature } from '../feature';
import {
  footPictures,
  type FootSpot,
  noteDocOf,
  noteEnds,
  noteRulesOf,
  noteTypeOf,
  onFootPictures,
  onPrinted,
  printedNotes,
  ruledFeet,
  setDrawn,
  setFeet,
} from '../feet';
import { footnotes, onFootnotes } from '../footmarks';
import { breakText, canvasMeasure, type Line, type Para, readPara } from '../lines';
import { numbers } from '../nodes/footmark';
import { footRuleOf, onFootRule } from '../pdf-rules';
import { isFootnote } from '../regions';
import { pinnedLines } from '../settle';
import { PX } from '../sheets';
import { target } from '../slices';

const CSS = `
.pg-fnl{position:absolute;inset:0;pointer-events:none;z-index:1}
.pg-fnl .pg-fn{display:contents}
.pg-fnl .pg-fnr,.pg-fnl .pg-fnm{position:absolute;margin:0;white-space:pre;color:#111;pointer-events:auto;cursor:text;
  font:var(--pg-body-style,normal) var(--pg-body-weight,400) var(--pg-fn-size)/var(--pg-fn-line) var(--pages-font-body,var(--pw-font-serif)),serif;
  font-kerning:normal;font-variant-ligatures:normal;font-feature-settings:normal}
.pg-fnl .pg-fnr[hidden]{display:none}
.pg-fnl .pg-fnm{text-align:right}
.pg-fnl .pg-fnm sup{font-size:75%;line-height:0}
.pg-fnl .pg-fnr i{font-style:italic}
.pg-fnl .pg-fnr b{font-weight:700}
.pg-fnl .pg-fnr code{font-family:var(--pw-font-mono),monospace;font-size:.9em}
.pg-fnl .pg-fnrule{position:absolute;background:#111}
.pg-root[data-reading] .pg-fnl{position:static;max-width:44rem;margin:0 auto;padding:0 1rem;box-sizing:border-box}
.pg-root[data-reading] .pg-fnl .pg-fn{display:block;margin:.4em 0}
.pg-root[data-reading] .pg-fnl .pg-fnr,.pg-root[data-reading] .pg-fnl .pg-fnm{position:static;display:inline;white-space:normal;word-spacing:normal!important}
.pg-root[data-reading] .pg-fnl .pg-fnrule{display:none}
`;

/** A note as it is set: its words as the breaker reads them, its lines, and the PDF's, if had. */
type NoteSet = {
  doc: PMNode;
  para: Para;
  lines: Line[];
  /** Each line as the build printed it, where its lines are the PDF's: its page and baseline. */
  printed: { page: number; x: number; y: number }[] | null;
  slices?: number[];
  baselines?: number[];
};

const MARKS: Record<string, string> = { emph: 'i', textit: 'i', textbf: 'b', texttt: 'code' };

export const feet: PagesFeature = {
  name: 'feet',
  mount(env) {
    const { bridge, frame: f } = env;
    const type = noteTypeOf(f);
    const rules = noteRulesOf(f);
    const measure = canvasMeasure();

    const style = document.createElement('style');
    style.nonce = env.opts.nonce;
    style.textContent = CSS;
    document.head.append(style);
    const layer = document.createElement('div');
    layer.className = 'pg-fnl';
    layer.style.setProperty('--pg-fn-size', `${type.size}px`);
    layer.style.setProperty('--pg-fn-line', `${type.leading}px`);
    env.root.append(layer);

    // ---- the note's type, read from the layer: its face, and its baseline in a row
    let read: { version: number; font: string; below: number } | null = null;
    const face = () => {
      if (read && read.version === env.version()) return read;
      const row = document.createElement('div');
      row.className = 'pg-fnr';
      row.style.visibility = 'hidden';
      const mark = document.createElement('span');
      mark.style.cssText = 'display:inline-block;width:0;height:0';
      row.append('x', mark);
      layer.append(row);
      const cs = getComputedStyle(row);
      const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const below = mark.getBoundingClientRect().bottom - row.getBoundingClientRect().top;
      row.remove();
      measure.clear();
      read = { version: env.version(), font, below };
      return read;
    };
    const fontOf = (marks: readonly string[]) => {
      const base = face().font;
      if (marks.includes('texttt')) return `${0.9 * type.size}px monospace`;
      const italic = marks.includes('emph') || marks.includes('textit');
      const bold = marks.includes('textbf');
      return !italic && !bold
        ? base
        : base.replace(/^\S+ \S+/, `${italic ? 'italic' : 'normal'} ${bold ? '700' : '400'}`);
    };
    const atomWidth = (atom: PMNode) => measure(String(atom.attrs.src ?? ''), face().font);

    // ---- each note's lines: the PDF's where it printed the note as it is, else TeX's
    /** Changes when what the notes are set from does: the build's lines, or the faces. */
    let gen = 0;
    let genAt = { version: -1, printed: printedNotes(bridge) };
    const sets = new WeakMap<PMNode, { gen: number; set: NoteSet | null }>();
    const setOf = (atom: PMNode): NoteSet | null => {
      if (!isFootnote(atom)) return null;
      const printedNow = printedNotes(bridge);
      if (genAt.version !== env.version() || genAt.printed !== printedNow) {
        genAt = { version: env.version(), printed: printedNow };
        gen++;
      }
      const had = sets.get(atom);
      if (had && had.gen === gen) return had.set;
      const set = setUp(atom, printedNow.get(String(atom.attrs.src)));
      sets.set(atom, { gen, set });
      return set;
    };
    const setUp = (
      atom: PMNode,
      printed: ReturnType<ReturnType<typeof printedNotes>['get']>,
    ): NoteSet | null => {
      const doc = noteDocOf(String(atom.attrs.src));
      if (!doc) return null;
      const para = readPara(doc, fontOf, atomWidth);
      const full = { width: f.colW, indent: type.indent, justify: true };
      const all = printed?.pieces.flatMap((p) =>
        p.lines.map((l) => ({ ...l, page: p.page, x: p.x })),
      );
      if (all?.length) {
        const ends = noteEnds(
          para.text,
          all.map((l) => l.text),
        );
        const lines = ends && pinnedLines(para, ends, full, measure);
        if (lines && lines.length === all.length)
          return {
            doc,
            para,
            lines,
            printed: all,
            slices: all.map((l) => sliceOf({ page: l.page, x: l.x, y: l.y, width: 0 }, f)),
            baselines: printed?.sharedSource ? undefined : all.map((l) => l.y * PX - f.y),
          };
      }
      // TeX's lines in the note's type: the face drawn is narrower than TeX's design at this size
      // by `ratio`, so the lines are broken in a column that much narrower, then set full width.
      const r = type.ratio;
      const g = type.glue;
      const broken = breakText(
        para,
        {
          width: f.colW / r,
          indent: type.indent / r,
          justify: true,
          space: {
            width: g.width / r,
            stretch: g.stretch / r,
            shrink: g.shrink / r,
            extra: g.extra / r,
          },
        },
        measure,
        { policy: 'tex' },
      ).lines;
      const ends = broken.slice(0, -1).map((l) => ({ to: l.to, hyphen: l.hyphen }));
      const lines = pinnedLines(para, ends, full, measure) ?? broken;
      return { doc, para, lines, printed: null };
    };

    // ---- the notes, drawn at the foot of each slice
    /** The note whose mark is at this place is open for typing: its lines make way. */
    let open: number | null = null;
    /** Where each note is drawn, by its mark's place: its column's left and its first row's top. */
    let spots = new Map<number, { left: number; top: number; bottom: number }>();
    let drawnFrom = '';
    /** Whether the class draws `\footnoterule` (feet.ts `ruledFeet`): read once the text is here. */
    let ruled: boolean | undefined;

    /** The `i`th note of block `b`, in its marks' order (as feature.ts `notesOf` counts them). */
    const noteOf = (b: number, i: number) => {
      const { start, node } = env.layout.block(b);
      let n = 0;
      let found: { atom: PMNode; pos: number; set: NoteSet } | null = null;
      node.descendants((child, pos) => {
        if (found) return false;
        if (!child.isInline || !child.isAtom) return true;
        const set = setOf(child);
        if (set && n++ === i) found = { atom: child, pos: start + 1 + pos, set };
        return false;
      });
      return found as { atom: PMNode; pos: number; set: NoteSet } | null;
    };

    const markOf = (atom: PMNode, doc: PMNode, counted: { m: Map<PMNode, number> | null }) => {
      const printed = footnotes(bridge).get(String(atom.attrs.src))?.mark;
      if (printed) return printed;
      counted.m ??= numbers(doc);
      return String(counted.m.get(atom) ?? '*');
    };

    /** A line's words as elements, in the fonts they were measured in. */
    const words = (set: NoteSet, line: Line): Node[] => {
      const out: Node[] = [];
      const to = line.to - line.trail;
      let at = 0;
      set.doc.forEach((child) => {
        const from = at;
        at += child.isText ? child.text!.length : 1;
        if (at <= line.from || from >= to) return;
        if (!child.isText) {
          const code = document.createElement('code');
          code.textContent = String(child.attrs.src ?? '');
          out.push(code);
          return;
        }
        let node: Node = document.createTextNode(
          child.text!.slice(Math.max(0, line.from - from), to - from),
        );
        for (const m of child.marks) {
          const tag = MARKS[m.type.name];
          if (!tag) continue;
          const el = document.createElement(tag);
          el.append(node);
          node = el;
        }
        out.push(node);
      });
      if (line.hyphen) out.push(document.createTextNode('-'));
      return out;
    };

    const draw = (view: EditorView) => {
      // What the notes are set from as they are drawn now (`setOf`): told once they are drawn.
      const printed = printedNotes(bridge);
      const n = env.layout.slices();
      type Part = NotePart & { pos: number; atom: PMNode; set: NoteSet };
      const slices: { k: number; parts: Part[]; baselines: number[][] }[] = [];
      for (let k = 0; k < n; k++) {
        const foot = env.layout.foot(k);
        if (!foot?.feet.length) continue;
        const parts: Part[] = [];
        for (const p of foot.feet) {
          const note = noteOf(p.block, p.note);
          if (note) parts.push({ ...p, ...note });
        }
        if (!parts.length) continue;
        // On the build's baselines where every line here is one the build printed on this slice,
        // and the page's text ends above them by \skip\footins at least (shrunk as far as it may).
        const page = Math.floor(k / f.cols);
        const pdfY = (p: Part, l: number) => page * (f.pageH + f.gap) + p.set.printed![l]!.y * PX;
        const pdf =
          parts.every((p) => {
            for (let l = p.from; l < p.to; l++) if (p.set.slices?.[l] !== k) return false;
            return true;
          }) &&
          foot.bottom + rules.skip - rules.shrink <=
            pdfY(parts[0]!, parts[0]!.from) - rules.sep + 0.5;
        let y = foot.bottom + rules.skip + rules.sep;
        const baselines = parts.map((p) => {
          const out: number[] = [];
          for (let l = p.from; l < p.to; l++) {
            out.push(pdf ? pdfY(p, l) : y);
            y += rules.leading;
          }
          return out;
        });
        slices.push({ k, parts, baselines });
      }
      // The notes drawn as the build's pictures, by slice: the rule goes above them too.
      const pictured = footPictures(bridge);
      const text = env.source.ytext;
      ruled ??= text.length ? ruledFeet(text.toString()) : undefined;
      const key = JSON.stringify([
        gen,
        ruled,
        open,
        face().below,
        [...pictured],
        slices.map((s) => [
          s.k,
          s.baselines,
          s.parts.map((p) => [p.pos, p.from, p.to, p.set.lines.map((l) => [l.to, l.space, l.fit])]),
        ]),
        [...footnotes(bridge)].map(([k, v]) => k + v.mark),
        footRuleOf(env.root),
      ]);
      const drawn = { printed, asText: slices.length > 0 };
      if (key === drawnFrom) return setDrawn(bridge, drawn);
      drawnFrom = key;
      const below = face().below;
      const counted = { m: null as Map<PMNode, number> | null };
      const out: Node[] = [];
      const nextSpots = new Map<number, { left: number; top: number; bottom: number }>();
      /**
       * \footnoterule: 3pt above the column's first note's top, .4pt thick, as wide as the build
       * printed it (pdf-rules.ts `footRuleWidth`), else article's .4 of the column; none where the
       * class's is empty.
       */
      const ruleW = footRuleOf(env.root);
      const ruleOver = (k: number, top: number) => {
        if (ruled === false) return;
        const rule = document.createElement('div');
        rule.className = 'pg-fnrule';
        rule.setAttribute('aria-hidden', 'true');
        rule.style.left = `${target(k, f).x}px`;
        rule.style.top = `${top - 3 * (96 / 72.27)}px`;
        rule.style.width = `${ruleW === null ? 0.4 * f.colW : ruleW * PX}px`;
        rule.style.height = `${0.4 * (96 / 72.27)}px`;
        out.push(rule);
      };
      // A column whose notes are all pictures has its rule above them.
      for (const [k, top] of pictured) if (!slices.some((s) => s.k === k)) ruleOver(k, top);
      for (const { k, parts, baselines } of slices) {
        const x = target(k, f).x;
        // Above the first note, or above a note drawn as a picture higher up the foot.
        ruleOver(k, Math.min(baselines[0]![0]! - rules.sep, pictured.get(k) ?? Infinity));
        parts.forEach((p, pi) => {
          const mark = markOf(p.atom, view.state.doc, counted);
          const group = document.createElement('div');
          group.className = 'pg-fn';
          group.setAttribute('role', 'note');
          group.setAttribute('aria-label', `Footnote ${mark}${p.from > 0 ? ', continued' : ''}`);
          group.dataset.pos = String(p.pos);
          for (let l = p.from; l < p.to; l++) {
            const line = p.set.lines[l]!;
            const top = baselines[pi]![l - p.from]! - below;
            if (l === 0) {
              const m = document.createElement('div');
              m.className = 'pg-fnm';
              m.setAttribute('aria-hidden', 'true');
              m.style.left = `${x}px`;
              m.style.top = `${top}px`;
              m.style.width = `${type.indent}px`;
              const sup = document.createElement('sup');
              sup.textContent = mark;
              m.append(sup);
              group.append(m);
            }
            const row = document.createElement('div');
            row.className = 'pg-fnr';
            row.dataset.line = String(l);
            const indent = l === 0 ? type.indent : 0;
            row.style.left = `${x + indent}px`;
            row.style.top = `${top}px`;
            if (line.space) row.style.wordSpacing = `${line.space.toFixed(3)}px`;
            row.hidden = open === p.pos;
            if (line.fit === undefined) row.append(...words(p.set, line));
            else {
              // A fitted line's letters at their share of the note's size (lines.ts `Line.fit`).
              const fit = document.createElement('span');
              fit.className = 'pg-fit';
              fit.style.fontSize = `${+line.fit.toFixed(4)}em`;
              fit.append(...words(p.set, line));
              row.append(fit);
            }
            group.append(row);
            if (p.from === 0 || !nextSpots.has(p.pos)) {
              const had = nextSpots.get(p.pos);
              nextSpots.set(p.pos, {
                left: x,
                top: had?.top ?? top,
                bottom: top + rules.leading,
              });
            }
          }
          out.push(group);
        });
      }
      spots = nextSpots;
      layer.replaceChildren(...out);
      setDrawn(bridge, drawn);
      // After the galley: in the reading layout the notes come after the text.
      if (env.root.lastElementChild !== layer) env.root.append(layer);
    };

    // ---- opening a note where it is drawn
    let editor: EditorView | null = null;
    const press = (event: MouseEvent) => {
      if (event.button !== 0) return;
      const group = (event.target as Element).closest<HTMLElement>('.pg-fn');
      if (!group || !layer.contains(group)) return;
      const view = env.view();
      const pos = Number(group.dataset.pos);
      const atom = view.state.doc.nodeAt(pos);
      if (!atom || !isFootnote(atom)) return;
      event.preventDefault();
      if (open !== pos)
        view.someProp('handleDoubleClickOn', (h) => h(view, pos, atom, pos, event, true));
      // The caret where it was pressed, in the note's editor now over the note.
      const ed = editor;
      if (open !== pos || !ed) return;
      const at = ed.posAtCoords({ left: event.clientX, top: event.clientY });
      if (at) ed.dispatch(ed.state.tr.setSelection(TextSelection.create(ed.state.doc, at.pos)));
    };
    layer.addEventListener('mousedown', press);

    const rect = (pos: number): FootSpot | null => {
      const s = spots.get(pos);
      if (!s) return null;
      const r = layer.getBoundingClientRect();
      return {
        layer,
        box: new DOMRect(r.left + s.left, r.top + s.top, f.colW, s.bottom - s.top),
        size: type.size,
        leading: type.leading,
        indent: type.indent,
      };
    };

    let view: EditorView | null = null;
    setFeet(bridge, {
      spot: rect,
      opened(pos, ed) {
        open = ed ? pos : null;
        editor = ed;
        if (view) draw(view);
      },
    });
    const stops = [
      onPrinted(bridge, () => env.relayout('rebreak')),
      onFootnotes(bridge, () => view && draw(view)),
      onFootPictures(bridge, () => view && draw(view)),
      onFootRule(env.root, () => view && draw(view)),
    ];

    return {
      plugins: [
        new Plugin({
          // Drawn from `start` on: the layout is not to be asked while the editor is being made.
          view: () => ({ update: (v) => view && draw(v) }),
        }),
      ],
      start(v) {
        view = v;
        draw(v);
      },
      layout: {
        note(atom) {
          const set = setOf(atom);
          return set && { lines: set.lines.length, slices: set.slices, baselines: set.baselines };
        },
        noteRules: () => rules,
      },
      destroy() {
        for (const stop of stops) stop();
        setFeet(bridge, null);
        layer.removeEventListener('mousedown', press);
        layer.remove();
        style.remove();
      },
    };
  },
};
