// Pages feature: section numbers before headings (G1-F4; nodes/heading.ts says which number and
// where it comes from). The number is a widget before the heading's text: it is not in the
// document, so it is never edited, selected as source or written into the file's bytes. The
// breaker measures it (`layout.lead`: the heading's first line is that much narrower), so the
// heading's lines end where the PDF's do.
//
// Numbers are counted from the text (P19) a moment after it changes (counted.ts: not again after
// a key that changes nothing that counts), and taken from the build where the build is of this
// very text. A heading that is added or removed renumbers the ones
// after it at the next layout.
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { type Numbers, numbers, onNumbers } from '../../numbers';
import { edited } from '../../pdfstate';
import type { PagesFeature } from '../feature';
import {
  agrees,
  arrivals,
  type Built,
  GAP_EM,
  type HeadingNumber,
  type HeadingSamples,
  headingNumbers,
  numberGapOf,
  structureOf,
} from '../nodes/heading';
import { PX } from '../sheets';
import { countedOf } from '../counted';
import type { Numbered } from '../numbers';

declare module '../view' {
  interface PagesOptions {
    /** Number samples from the look used to draw this page. */
    headingLook?: HeadingSamples;
  }
}

/**
 * The sectioning each set of the build's numbers arrived to, per text: kept past the view that
 * was there when they arrived, for the one drawn after it (nodes/heading.ts `arrivals`).
 */
const arrivedTo = arrivals<Numbers, object>();

/** How long the text rests before its numbers are counted again (milliseconds). */
const REST = 60;

const tagOf = (level: number) => `h${Math.min(level + 1, 6)}`;

/** The number as drawn: text in the heading's face, in a box of the width the breaker was told. */
function widget(text: string, from: string, width: number, level: number): HTMLElement {
  const el = document.createElement('span');
  el.className = 'pg-hnum';
  el.dataset.level = String(level);
  el.dataset.from = from;
  el.contentEditable = 'false';
  el.textContent = text;
  const s = el.style;
  s.display = 'inline-block';
  s.width = `${width}px`;
  s.whiteSpace = 'nowrap';
  s.textIndent = '0';
  s.userSelect = 'none';
  s.setProperty('-webkit-user-select', 'none');
  return el;
}

export const headings: PagesFeature = {
  name: 'headings',
  mount(env) {
    const FILE = env.source.path ?? 'main.tex';
    const ytext = env.source.ytext;

    // ---- the numbers of the text -------------------------------------------------------------
    let numbered: Numbered | null = null;
    let list: HeadingNumber[] = [];
    /** The paper's sectioning when the build arrived: the build's numbers are of that text. */
    let built: string | null = null;
    const fromBuild = (): Built | null => {
      const n = numbers();
      return n.known && !n.stale && built !== null && numbered && built === structureOf(numbered)
        ? n
        : null;
    };
    const count = () => {
      numbered = countedOf(ytext, FILE, numbers().labels);
      list = headingNumbers(numbered, fromBuild(), env.opts.headingLook);
    };

    // The number of each heading node of the document, as laid out.
    const numberOf = new WeakMap<PMNode, HeadingNumber>();
    /** Give the document's headings their numbers; whether any heading's number changed. */
    const assign = (doc: PMNode): boolean => {
      if (!numbered) count();
      const nodes: PMNode[] = [];
      doc.forEach((node) => {
        if (node.type.name === 'heading') nodes.push(node);
      });
      // A text a moment behind the document (or ahead of it) is not read as if it agreed.
      if (
        !agrees(
          nodes.map((n) => n.attrs.level),
          list,
        )
      )
        return false;
      let changed = false;
      nodes.forEach((node, i) => {
        const had = numberOf.get(node);
        if (had?.number !== list[i].number || had?.from !== list[i].from) changed = true;
        numberOf.set(node, list[i]);
      });
      return changed;
    };

    // ---- widths ------------------------------------------------------------------------------
    /**
     * The room the number and its gap take, as the breaker is told and the widget is drawn. The
     * gap is the PDF's where the look measured it (`\@svsec.~` leaves a quarter of an em, not a
     * quad), else a quad.
     */
    const widthOf = (number: string, level: number) => {
      const face = env.face(tagOf(level));
      const gap = numberGapOf(env.opts.headingLook, level);
      return face.width(number) + (gap === null ? GAP_EM * face.size : gap * PX);
    };

    // ---- when the text moves on --------------------------------------------------------------
    let timer = 0;
    let live = false;
    let dead = false;
    const refresh = () => {
      if (dead || !live) return;
      count();
      if (assign(env.view().state.doc)) env.relayout('rebreak');
    };
    const soon = () => {
      clearTimeout(timer);
      timer = window.setTimeout(refresh, REST);
    };
    const onText = () => soon();
    ytext.observe(onText);
    /**
     * The sectioning the build's numbers belong to: the text, as it is when they arrive. `late`:
     * they arrived before this view was made, perhaps with no view there to read the text then.
     */
    const takeBuild = (late: boolean) => {
      const n = numbers();
      // Read once for these numbers and this text (`arrivedTo`), from the one count (counted.ts).
      built = arrivedTo(
        n,
        ytext,
        () => (n.known && !n.stale ? structureOf(countedOf(ytext, FILE, n.labels)) : null),
        late ? edited : undefined,
      );
    };
    takeBuild(true);
    const offBuilt = onNumbers(() => {
      takeBuild(false);
      soon();
    });

    const draw = new Plugin({
      props: {
        decorations(state) {
          assign(state.doc);
          const out: Decoration[] = [];
          state.doc.forEach((node, pos) => {
            const had = node.type.name === 'heading' ? numberOf.get(node) : undefined;
            if (!had?.number) return;
            const { number, from } = had;
            const level = node.attrs.level as number;
            const width = widthOf(number, level);
            out.push(
              Decoration.widget(pos + 1, () => widget(number, from, width, level), {
                side: -1,
                ignoreSelection: true,
                key: `pg-hnum|${number}|${from}|${width}|${level}`,
              }),
            );
          });
          return out.length ? DecorationSet.create(state.doc, out) : null;
        },
      },
    });

    return {
      plugins: [draw],
      layout: {
        begin: (doc) => void assign(doc),
        leadText: (node) => numberOf.get(node)?.number ?? null,
        lead(node) {
          const number = node.type.name === 'heading' ? numberOf.get(node)?.number : null;
          return number ? widthOf(number, node.attrs.level) : 0;
        },
      },
      start() {
        live = true;
      },
      destroy() {
        dead = true;
        clearTimeout(timer);
        ytext.unobserve(onText);
        offBuilt();
      },
    };
  },
};
