// Pages: a table on the page (P30; DESIGN 2.4 and 3.2, "Tables").
//
// A table is a hard block (hardview.ts): the build's rectangle of it, at the size TeX gave it. A
// simple one, a plain grid the parser reads cell by cell (P29a's `cells`), is drawn over that
// rectangle as a real table in the class's style, and the picture under it is not shown:
//
// - **Its look.** The paper's body type, TeX's rows (one baseline each) and `\tabcolsep` between
//   columns. Each column is aligned as its specification says (`l`, `c`, `r`), with the rules its
//   `|` draw, and `@{}` takes the space at its side away. Each `\hline`, `\toprule`, `\midrule`
//   and `\bottomrule` is a rule between rows, booktabs' with its own weight and space. A row
//   followed by a rule is the table's head. The caption is set where the LaTeX has it, above or
//   below, headed as the PDF printed it ("Table 1:"). A table with any other kind of column
//   (`p{}`, `X`, `>{}`), a rule across part of it (`\cline`), or anything else between its rows
//   stays the picture from the PDF, as a table that is not a plain grid does.
// - **Its cells, typed in place.** Each cell, and the caption, is an editor of its own (the
//   bridge's `floatPart`, typed in as a footnote's note is: footnote.ts `partEditor`): each key a
//   splice of that cell's words and nothing else, never its `&` or `\\`. A percent sign typed in
//   a cell is written `\%`, as in the text (F29-PERCENT). A click selects the table, as any
//   picture (hardview.ts); a click in a cell of the selected table puts the caret there. Tab,
//   Enter and an arrow past a cell's end go to the next cell (the caption counts as one, in
//   reading order), and past the last, to the text after the table; Shift+Tab and an arrow past
//   its start go back; Escape gives the table back, selected. The spaces after a cell's words
//   on its line are its own in the text (P29a), but not where the caret goes: End, a click past
//   the words and an arrow stop at their end, so that Backspace there deletes what is seen.
// - **The bar.** Shown on the selected table; Tab from the table goes into it. LaTeX opens the
//   source under the table, as Enter does; Escape comes back to the table drawn as cells. "Add a
//   row" puts an empty row after the last (`tableEdit`), with the caret in its first cell. A row
//   added makes the table that much taller until the next build draws it.
import type { FloatPart, Note } from '@paperweave/bridge';
import { floatParts, type Table, tableEdit } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { MiniExit } from '../mini-editor';
import { blockChange, type FigureEnv } from './float';
import { type PartEditor, partEditor } from './footnote';

/** The environments drawn as tables. */
export const isTable = (env: string) => /^table\*?$/.test(env);

/** A table's head as classes print it: "Table 1:", "Table 2.", "Table 3.1:". */
const HEAD = /\b(Table\s*[0-9]+(?:\.[0-9]+)*[a-z]?\s*[:.])/;

/** The head of the caption printed in the PDF's text of a table's rectangle, or null. */
export const printedHead = (said: string): string | null =>
  HEAD.exec(said.normalize('NFKC'))?.[1]!.replace(/\s+/g, ' ') ?? null;

export type Column = {
  align: 'left' | 'center' | 'right';
  /** A `|` at its side. */
  ruleLeft: boolean;
  ruleRight: boolean;
  /** `\tabcolsep` at its side; not where `@{}` is. */
  padLeft: boolean;
  padRight: boolean;
};

const ALIGN = { l: 'left', c: 'center', r: 'right' } as const;

/**
 * The columns a specification makes (`lrr`, `|l|c|`, `@{}lr@{}`), or null where it has anything
 * a column here cannot show: a column of another kind, or an `@{…}` with something in it.
 */
export function columnsOf(spec: string): Column[] | null {
  const out: Column[] = [];
  let next = { ruleLeft: false, padLeft: true };
  for (let i = 0; i < spec.length; i++) {
    const c = spec[i]!;
    if (/\s/.test(c)) continue;
    const last = out[out.length - 1];
    if (c === '|') {
      if (last) last.ruleRight = true;
      else next.ruleLeft = true;
    } else if (c === '@') {
      const m = /^@\{\s*\}/.exec(spec.slice(i));
      if (!m) return null;
      if (last) last.padRight = false;
      next.padLeft = false;
      i += m[0].length - 1;
    } else if (c === 'l' || c === 'c' || c === 'r') {
      out.push({ align: ALIGN[c], ...next, ruleRight: false, padRight: true });
      next = { ruleLeft: false, padLeft: true };
    } else return null;
  }
  return out.length ? out : null;
}

/** A rule between rows: `\hline`, booktabs' `\toprule` or `\bottomrule`, and `\midrule`. */
export type Rule = 'none' | 'hline' | 'heavy' | 'light';
const RULES: Record<string, Rule> = {
  hline: 'hline',
  toprule: 'heavy',
  bottomrule: 'heavy',
  midrule: 'light',
};

/**
 * The rule before each row of a simple table, and after the last (one more than its rows), from
 * what is written between them; null where anything else is there (a rule across some columns,
 * `\addlinespace`, a command).
 */
export function rulesOf(src: string, table: Table): Rule[] | null {
  const end = /\\end\{tabular[x*]?\}/.exec(src.slice(table.spec.end))?.index;
  if (end === undefined) return null;
  const out: Rule[] = [];
  for (let k = 0; k <= table.rows.length; k++) {
    const from = k ? table.lines[k - 1]!.end : table.spec.end + 1;
    const to = k < table.rows.length ? table.rows[k]![0]!.at : table.spec.end + end;
    // Comments are not printed.
    let between = src.slice(from, to).replace(/(^|[^\\])%.*$/gm, '$1');
    let rule: Rule = 'none';
    for (;;) {
      between = between.trimStart();
      const m = /^\\(hline|toprule|midrule|bottomrule)(?![a-zA-Z])(?:\s*\[[^\]]*\])?/.exec(between);
      if (!m) break;
      rule = RULES[m[1]!]!;
      between = between.slice(m[0].length);
    }
    if (between.trim()) return null;
    out.push(rule);
  }
  return out;
}

// In the reading layout (a narrow window) the table is its picture, scaled to the column as every
// picture is there: its cells, set on one line each, would run past a column of 320 px.
export const TABLE_CSS = `
.pg-hard-wrap .pg-tab{position:absolute;top:0;left:0;right:0;z-index:1;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;background:#fff;color:inherit;text-indent:0;white-space:normal;word-spacing:normal!important;letter-spacing:normal;font:400 var(--pg-size)/var(--pg-line) var(--pages-font-body,var(--pw-font-serif)),serif}
.pg-hard-wrap .pg-tab[data-left]{align-items:flex-start}
.pg-hard-wrap .pg-tab-on .pg-hard-body canvas{visibility:hidden}
.pg-tab .pg-tab-grid{border-collapse:collapse;border-spacing:0;margin:0}
.pg-tab .pg-tab-grid td,.pg-tab .pg-tab-grid th{padding:0 8px;font:inherit;vertical-align:baseline;border:0 solid currentColor}
.pg-tab .pg-tab-cell{outline:none;white-space:pre;min-width:.5em;border-radius:1px}
.pg-root .pg-galley .pg-tab .pg-tab-cell,.pg-root .pg-galley .pg-tab .pg-tab-cell *{text-wrap-mode:nowrap!important}
.pg-tab .pg-tab-cell p{margin:0;padding:0;text-indent:0;white-space:pre}
.pg-tab .pg-tab-cell:focus,.pg-tab .pg-tab-text:focus{box-shadow:0 0 0 1.5px #2f6fd0}
.pg-tab .pg-tab-cap{align-self:stretch;text-align:center}
.pg-tab .pg-tab-grid+.pg-tab-cap{margin-top:13.33px}
.pg-root .pg-galley .pg-tab .pg-tab-cap,.pg-root .pg-galley .pg-tab .pg-tab-cap *{text-wrap-mode:wrap!important}
.pg-tab .pg-tab-text{display:inline-block;vertical-align:top;max-width:100%;text-align:justify;text-align-last:left;outline:none;white-space:pre-wrap;min-height:1em;border-radius:2px}
.pg-tab .pg-tab-text p{margin:0;padding:0;text-indent:0;white-space:pre-wrap}
.pg-tab .pg-tab-text p::before{content:var(--pg-tab-label,"");font-style:var(--pg-cap-head-style,normal);font-weight:var(--pg-cap-head-weight,400)}
.pg-tab .pg-tab-after{font-size:0;line-height:0}
.pg-tab .pw-atom{font-family:var(--pw-font-mono),monospace;font-size:.9em;color:#14325c}
.pg-root[data-reading] .pg-hard-wrap .pg-tab{display:none}
.pg-root[data-reading] .pg-hard-wrap .pg-tab-on{padding-bottom:0!important}
.pg-root[data-reading] .pg-hard-wrap .pg-tab-on .pg-hard-body canvas{visibility:visible}
`;

/** Where the table's picture is: the PDF's text in it, and its height in pixels. */
export type TablePlace = { said: string; h: number };

/** One part typed in: a cell, or the caption. */
type Slot = { which: FloatPart; part: PartEditor };

/** What the table is drawn from, read from its LaTeX; null where it is not drawn. */
type Read = {
  table: Table;
  columns: Column[];
  rules: Rule[];
  label: string | null;
  caption: boolean;
  captionAbove: boolean;
  centred: boolean;
};

/** A rule's weight, as TeX sets it. */
const WEIGHT: Record<Exclude<Rule, 'none'>, string> = {
  hline: '0.4pt',
  heavy: '.08em',
  light: '.05em',
};

/**
 * A simple table drawn over its picture (P30). `host` is the box its picture is drawn in
 * (hard.ts's root): the table is set in it, from its top.
 */
export class TableView {
  private readonly env: FigureEnv;
  private readonly host: HTMLElement;
  private readonly root: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly latexButton: HTMLButtonElement;
  private readonly rowButton: HTMLButtonElement;
  private grid: HTMLTableElement | null = null;
  private slots: Slot[] = [];
  /** What it was last drawn as: the parts it has, its columns and its rules. */
  private shape = '';
  private place: TablePlace | null = null;
  /** What it was last shown for (`show`). */
  private shown = '';
  private label: string | null = null;
  private extraPx = 0;
  /** The cell the caret goes to once it is there (a row was added). */
  private want: FloatPart | null = null;
  private dead = false;
  private src: string;

  constructor(env: FigureEnv, host: HTMLElement, src: string) {
    this.env = env;
    this.host = host;
    this.src = src;
    this.root = document.createElement('div');
    this.root.className = 'pg-tab';
    this.root.hidden = true;
    // A press in a cell of the table that is selected is the cell's: not the picture's
    // (hardview.ts), which selects the table, nor one beside the text (view.ts).
    this.root.addEventListener('mousedown', (e) => {
      if (this.active() && this.contains(e.target)) e.stopPropagation();
    });
    this.bar = document.createElement('div');
    this.bar.className = 'pg-fig-bar';
    this.bar.setAttribute('role', 'toolbar');
    this.bar.addEventListener('mousedown', (e) => e.stopPropagation());
    this.bar.addEventListener('keydown', (e) => {
      // The bar's keys are its own: not the page's (keys.ts, hardview.ts).
      e.stopPropagation();
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      env.select();
    });
    const button = (text: string, name: string | null, act: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      if (name) b.setAttribute('aria-label', name);
      b.addEventListener('click', act);
      return b;
    };
    this.latexButton = button('LaTeX', null, () => env.openLatex());
    this.rowButton = button('Add a row', null, () => void this.addRow());
    this.bar.append(this.latexButton, this.rowButton);
    this.root.append(this.bar);
    host.append(this.root);
  }

  /** Whether an event's target is one of its parts or its bar (not the page's to handle). */
  contains(target: EventTarget | null): boolean {
    return (
      target instanceof Node &&
      !this.root.hidden &&
      (this.bar.contains(target) || this.slots.some((s) => s.part.view.dom.contains(target)))
    );
  }

  /** Whether the table is the page's selection, or has the keyboard: a press in a cell is its. */
  active(): boolean {
    return (
      !!this.host.closest('.ProseMirror-selectednode') || this.root.contains(document.activeElement)
    );
  }

  /** How much taller than its picture the table is drawn, in pixels. */
  extra(): number {
    return this.extraPx;
  }

  /**
   * Draw it over its picture (`place`), or show the picture (null). The block is drawn again on
   * every layout of the page around it (each key typed above it): with nothing changed for the
   * table, nothing is done. Drawing reads its LaTeX again and measures it, which makes the browser
   * lay the page out there and then, once for each table on the page.
   */
  show(place: TablePlace | null) {
    const key = JSON.stringify([place, this.env.editable(), this.env.printed()]);
    if (key === this.shown) return;
    this.shown = key;
    this.place = place;
    this.draw();
  }

  /** The block's LaTeX changed (an edit here, a co-author's, an undo): what is shown follows. */
  update(src: string) {
    if (src === this.src) return;
    this.src = src;
    this.draw();
  }

  /** Tab on the selected table: the keyboard goes to the bar's first button. */
  enterBar(): boolean {
    if (this.dead || this.root.hidden) return false;
    this.latexButton.focus();
    return document.activeElement === this.latexButton;
  }

  destroy() {
    this.dead = true;
    for (const s of this.slots) s.part.view.destroy();
    this.slots = [];
    this.root.remove();
    this.host.classList.remove('pg-tab-on');
    this.host.style.paddingBottom = '';
  }

  // ---- inside --------------------------------------------------------------------------------

  private now(which: FloatPart): Note | null {
    const pos = this.env.getPos();
    const { view } = this.env;
    return pos === undefined || view.isDestroyed
      ? null
      : this.env.bridge.floatPart(view.state, pos, which);
  }

  /** What the table is drawn from, or null where it stays its picture. */
  private read(): Read | null {
    if (!this.place) return null;
    const f = floatParts(this.src);
    const table = f?.table;
    if (!f || !table?.simple || !table.rows.length) return null;
    const columns = columnsOf(table.spec.text);
    const rules = columns && rulesOf(this.src, table);
    if (!columns || !rules || columns.length !== table.rows[0]!.length) return null;
    // The parser reads every cell as words, or none (P29a).
    if (!this.now({ row: 0, column: 0 })) return null;
    const label = printedHead(this.place.said);
    if (f.caption && (!label || !this.now('caption'))) return null;
    return {
      table,
      columns,
      rules,
      label,
      caption: !!f.caption,
      captionAbove: !!f.caption && f.caption.at < table.spec.at,
      centred: /\\centering(?![a-zA-Z])|\\begin\{center\}/.test(this.src.slice(0, table.spec.at)),
    };
  }

  private draw() {
    if (this.dead) return;
    const r = this.read();
    if (!r) {
      this.hide();
      return;
    }
    const shape = JSON.stringify([
      r.table.rows.map((row) => row.length),
      r.columns,
      r.rules,
      r.captionAbove,
      r.centred,
      r.caption,
    ]);
    if (shape !== this.shape) this.make(r, shape);
    else if (this.slots.some((s) => !s.part.sync())) {
      this.hide();
      return;
    }
    this.label = r.label;
    const cap = this.slots.find((s) => s.which === 'caption');
    cap?.part.view.dom.style.setProperty('--pg-tab-label', JSON.stringify(`${r.label} `));
    cap?.part.view.dom.setAttribute('aria-label', `Caption of ${this.env.printed()}`);
    this.named();
    this.bar.setAttribute('aria-label', this.env.printed());
    this.rowButton.hidden = !this.env.editable();
    this.root.hidden = false;
    this.host.classList.add('pg-tab-on');
    this.measure();
    // A row was added: the caret goes to its first cell, once it is drawn.
    const want = this.want && this.slots.find((s) => same(s.which, this.want!));
    if (want) {
      this.want = null;
      want.part.focus('start');
    }
  }

  private hide() {
    if (!this.root.hidden) {
      this.root.hidden = true;
      this.host.classList.remove('pg-tab-on');
    }
    this.measure();
  }

  /** The table's name: its caption's head as printed and its words as they are now. */
  private named() {
    const cap = this.slots.find((s) => s.which === 'caption');
    const name = cap ? `${this.label ?? ''} ${cap.part.view.state.doc.textContent}`.trim() : '';
    if (name) this.grid?.setAttribute('aria-label', name);
    else this.grid?.removeAttribute('aria-label');
  }

  /** Make the table's parts again: a cell, a row or a rule came or went. */
  private make(r: Read, shape: string) {
    const had = this.slots.find((s) => s.part.view.hasFocus())?.which;
    for (const s of this.slots) s.part.view.destroy();
    this.slots = [];
    this.grid?.remove();
    for (const c of this.root.querySelectorAll('.pg-tab-cap')) c.remove();
    this.shape = shape;
    this.root.toggleAttribute('data-left', !r.centred);

    const grid = document.createElement('table');
    grid.className = 'pg-tab-grid';
    const body = document.createElement('tbody');
    const { rows } = r.table;
    // A row with a rule under it, first, is the table's head.
    const head = rows.length > 1 && r.rules[1] !== 'none';
    rows.forEach((row, i) => {
      const tr = document.createElement('tr');
      row.forEach((_, j) => {
        const cell = document.createElement(head && i === 0 ? 'th' : 'td');
        if (head && i === 0) cell.setAttribute('scope', 'col');
        const col = r.columns[j]!;
        cell.style.textAlign = col.align;
        if (!col.padLeft) cell.style.paddingLeft = '0';
        if (!col.padRight) cell.style.paddingRight = '0';
        if (col.ruleLeft) cell.style.borderLeftWidth = WEIGHT.hline;
        if (col.ruleRight) cell.style.borderRightWidth = WEIGHT.hline;
        const above = r.rules[i]!;
        const below = r.rules[i + 1]!;
        if (above !== 'none') cell.style.borderTopWidth = WEIGHT[above];
        if (i === rows.length - 1 && below !== 'none') cell.style.borderBottomWidth = WEIGHT[below];
        // booktabs leaves room around its rules: \belowrulesep under one, \aboverulesep over one.
        if (above === 'heavy' || above === 'light') cell.style.paddingTop = '.65ex';
        if (below === 'heavy' || below === 'light') cell.style.paddingBottom = '.4ex';
        const slot = this.slot({ row: i, column: j }, `Row ${i + 1}, column ${j + 1}`);
        if (slot) cell.append(slot.part.view.dom);
        tr.append(cell);
      });
      body.append(tr);
    });
    grid.append(body);
    this.grid = grid;

    const caption = r.caption ? document.createElement('div') : null;
    if (caption) {
      caption.className = 'pg-tab-cap';
      const slot = this.slot('caption', 'Caption');
      if (slot) caption.append(slot.part.view.dom);
    }
    if (caption && r.captionAbove) this.root.append(caption, grid);
    else this.root.append(grid, ...(caption ? [caption] : []));
    // In reading order: a caption above the table comes before its cells.
    if (r.captionAbove && this.slots.at(-1)?.which === 'caption')
      this.slots.unshift(this.slots.pop()!);
    if (had) this.slots.find((s) => same(s.which, had))?.part.focus('end');
  }

  /** An editor for one part, in reading order; null where the part is not read as words. */
  private slot(which: FloatPart, label: string): Slot | null {
    const first = this.now(which);
    if (!first) return null;
    const slot: Slot = {
      which,
      part: partEditor(
        {
          bridge: this.env.bridge,
          now: () => this.now(which),
          editable: () => this.env.editable(),
          say: this.env.say,
          undo: this.env.undo,
          label,
          className: which === 'caption' ? 'pg-tab-text' : 'pg-tab-cell',
          live: () => !this.dead && this.slots.includes(slot),
          exit: (how) => this.exit(slot, how),
          applied: () => {
            this.named();
            this.measure();
          },
        },
        first,
      ),
    };
    if (which !== 'caption') wordsOnly(slot.part.view, () => this.exit(slot, 'after'));
    slot.part.view.dom.addEventListener('focus', () => {
      // The caret came into a cell: the table is the page's selection, quietly, and what is
      // typed here is an undo step of its own.
      this.env.hold();
      this.env.undo?.stop?.();
    });
    this.slots.push(slot);
    return slot;
  }

  /** The keys that leave a part: to the next or the one before, or out of the table. */
  private exit(slot: Slot, how: MiniExit) {
    if (how === 'blur') return true;
    this.env.undo?.stop?.();
    const i = this.slots.indexOf(slot);
    queueMicrotask(() => {
      if (this.dead) return;
      if (how === 'escape') return this.env.select();
      const next = this.slots[how === 'after' ? i + 1 : i - 1];
      if (next) next.part.focus(how === 'after' ? 'start' : 'end');
      else if (how === 'after') this.env.leave(1);
      else this.env.select();
    });
    return true;
  }

  /** The table's room: over its picture, from its top, and what it adds below it. */
  private measure() {
    let extra = 0;
    if (this.place && !this.root.hidden) {
      this.root.style.minHeight = `${this.place.h}px`;
      extra = Math.max(0, this.root.offsetHeight - this.place.h);
    }
    this.host.style.paddingBottom = extra ? `${extra}px` : '';
    if (Math.abs(extra - this.extraPx) >= 0.5) {
      this.extraPx = extra;
      this.env.resize();
    }
  }

  /** Add an empty row after the last one, with the caret in its first cell, said. */
  private async addRow() {
    const table = floatParts(this.src)?.table;
    if (!table) return;
    const row = table.rows.length;
    const e = tableEdit(this.src, table, { kind: 'row-after', row: row - 1 });
    if (!e) return;
    this.want = { row, column: 0 };
    const name = this.env.printed();
    if (
      await blockChange(this.env, { at: e.at, end: e.at + e.length, insert: e.insert }, 'table')
    ) {
      this.env.say?.(`Row ${row + 1} added to ${name}.`);
      this.draw();
    } else this.want = null;
  }
}

/** Where a cell's words end in its editor: before the spaces after them. */
const wordsEnd = (doc: PMNode) => {
  const last = doc.firstChild?.lastChild;
  const spaces = last?.isText ? /[ \t]*$/.exec(last.text!)![0].length : 0;
  return doc.content.size - 1 - spaces;
};

/**
 * Keep a cell's caret in its words (`wordsEnd`): a move past them stops at their end, End goes
 * there, and Right there leaves the cell (`after`). The spaces after them take no room, so that a
 * column is aligned on its words, as TeX aligns it. What is typed moves the caret as it would.
 */
function wordsOnly(view: EditorView, after: () => void) {
  const dispatch = view.props.dispatchTransaction!;
  const toEnd = () =>
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, wordsEnd(view.state.doc))),
    );
  view.setProps({
    dispatchTransaction(tr: Transaction) {
      const end = wordsEnd(tr.doc);
      const past = !tr.docChanged && tr.selection.empty && tr.selection.head > end;
      if (past) tr.setSelection(TextSelection.create(tr.doc, end));
      dispatch.call(view, tr);
      // A move the browser made (a click past the words) is put where the editor has it.
      if (past && view.hasFocus()) {
        const at = view.domAtPos(end);
        document.getSelection()?.collapse(at.node, at.offset);
      }
    },
    decorations(state) {
      const end = wordsEnd(state.doc);
      const size = state.doc.content.size - 1;
      return end < size
        ? DecorationSet.create(state.doc, [Decoration.inline(end, size, { class: 'pg-tab-after' })])
        : null;
    },
  });
  view.dom.addEventListener(
    'keydown',
    (e) => {
      if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
      const sel = view.state.selection;
      if (e.key === 'End') toEnd();
      else if (e.key !== 'ArrowRight' || !sel.empty || sel.head < wordsEnd(view.state.doc)) return;
      else after();
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
}

const same = (a: FloatPart, b: FloatPart) =>
  a === b ||
  (typeof a === 'object' && typeof b === 'object' && a.row === b.row && a.column === b.column);
