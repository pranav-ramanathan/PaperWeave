// Pages: a figure on the page (P29; DESIGN 3.2, "Figures and captions").
//
// A figure is a hard block (hardview.ts): its picture is the rectangle of the last good build,
// at the size TeX gave it, cut from the PDF (crops.ts). What this adds:
//
// - **The caption as prose.** Where the build printed the caption (the last line in the figure's
//   rectangle that starts "Figure 1:" or "Fig. 1.", `printedCaption`), its words are set over
//   it, in the caption's type, as an editor of their own: a click in them puts the caret there,
//   and each key is a splice of the caption's bytes inside its braces and nothing else (the
//   bridge's `floatPart`, typed in as a footnote's note is: footnote.ts `partEditor`). The number
//   is the one the PDF printed. A caption that gains a line makes the figure that much taller;
//   one that loses a line keeps its room until the next build. Where the parser does not read the
//   caption as words (a display in it, braces that do not close), or the build printed none, the
//   PDF's own caption stays, and the LaTeX is edited as before.
// - **The bar.** Shown on the selected figure; Tab from the figure goes into it, Escape comes back.
//   LaTeX opens the source under the picture (as Enter does); Caption puts the caret at the end
//   of the caption; Placement writes the float's `[t]`, `[h]`, `[b]` or `[p]` (`placementEdit`);
//   Description is the picture's text for people who cannot see it (`alt=` in the options of
//   `\includegraphics`, `altEdit`); Remove takes the whole environment out, said, as one undo
//   step. Each change names the bytes it expects, and the server refuses it over a co-author's.
// - **What a screen reader hears.** The figure is named by its caption ("Figure 1: Counts …"),
//   and described by its picture's description, or told that it has none yet.
import type { Bridge, Command, CommandResult } from '@paperweave/bridge';
import { altEdit, floatParts, type Graphic } from '@paperweave/latex';
import { NodeSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { lineText, linesOf, type PrintedRun } from '../biblist';
import type { MiniExit } from '../mini-editor';
import { type PartEditor, partEditor } from './footnote';

/** The environments drawn as figures. */
export const isFigure = (env: string) => /^figure\*?$/.test(env);

// ---- the caption the build printed ---------------------------------------------------------

/** A caption's head as classes print it: "Figure 1:", "Fig. 2.", "Figure 3.1:". */
const HEAD = /^((?:Figure|Fig\.)\s*[0-9]+(?:\.[0-9]+)*[a-z]?\s*[:.])\s*/;

export type PrintedCaption = {
  /** Its head as printed: "Figure 1:". */
  label: string;
  /** Its first line's baseline, in points from the page's top, and the size of its type. */
  baseline: number;
  size: number;
  /** The lines it takes in the PDF. */
  lines: number;
};

/**
 * The caption the build printed in a figure's rectangle, from the PDF's text in it (biblist.ts
 * `runsIn`): its last line that starts with a caption's head, and the lines after it. Null where
 * there is none, or nothing is printed above it (a caption set over its picture is left as the
 * PDF has it).
 */
export function printedCaption(
  runs: readonly PrintedRun[],
  rect: { y: number },
): PrintedCaption | null {
  const lines = linesOf(runs);
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = HEAD.exec(lineText(lines[i]!));
    if (!m) continue;
    const { y, size } = lines[i]!;
    if (y - size < rect.y + 2) return null;
    return { label: m[1]!.replace(/\s+/g, ' '), baseline: y, size, lines: lines.length - i };
  }
  return null;
}

// ---- placement -----------------------------------------------------------------------------

/** The places the bar offers, by the letter LaTeX reads. '' is no option: LaTeX's default. */
export const PLACES: readonly { value: string; name: string; said: string }[] = [
  { value: '', name: 'Default', said: 'where LaTeX chooses' },
  { value: 't', name: 'Top', said: 'at the top of a page' },
  { value: 'h', name: 'Here', said: 'here, where it is in the text' },
  { value: 'b', name: 'Bottom', said: 'at the bottom of a page' },
  { value: 'p', name: 'Float page', said: 'on a page of floats' },
];

/**
 * A float's placement option, `[t]` after its `\begin{figure}`: where its letters are in `src`
 * (`at` to `end`, inside the brackets) and what they are; with no option, where one would go
 * (`at` === `end`, `value` null). Null where `src` does not start a figure or table.
 */
export function placementOf(src: string): { at: number; end: number; value: string | null } | null {
  const m = /^\\begin\{(?:figure|table)\*?\}/.exec(src);
  if (!m) return null;
  const after = m[0].length;
  // LaTeX looks past spaces, and one line break, for the `[`.
  const gap = /^[ \t]*(?:\n[ \t]*)?/.exec(src.slice(after))![0].length;
  if (src[after + gap] !== '[') return { at: after, end: after, value: null };
  const close = src.indexOf(']', after + gap);
  if (close < 0) return null;
  const value = src.slice(after + gap + 1, close);
  if (!/^[htbpH!\s]*$/.test(value)) return null;
  return { at: after + gap + 1, end: close, value };
}

/**
 * The edit that places the float at `value` ('' for LaTeX's default): the letters in its brackets
 * replaced, the option added, or taken out. Null where nothing is to change or it cannot be read.
 */
export function placementEdit(
  src: string,
  value: string,
): { at: number; end: number; insert: string } | null {
  const p = placementOf(src);
  if (!p || !/^[htbp]?$/.test(value) || (p.value ?? '') === value) return null;
  if (p.value === null) return { at: p.at, end: p.at, insert: `[${value}]` };
  if (!value) return { at: p.at - 1, end: p.end + 1, insert: '' };
  return { at: p.at, end: p.end, insert: value };
}

// ---- the figure's own parts ------------------------------------------------------------------

export const FIGURE_CSS = `
.pg-hard-wrap .pg-fig-cap{position:absolute;left:0;right:0;z-index:1;box-sizing:border-box;text-align:center;background:#fff;color:inherit;text-indent:0;white-space:normal;word-spacing:normal!important;letter-spacing:normal;font:400 var(--pg-caption-size,var(--pg-size))/var(--pg-caption-line,var(--pg-line)) var(--pages-font-body,var(--pw-font-serif)),serif}
.pg-root .pg-galley .pg-fig-cap,.pg-root .pg-galley .pg-fig-cap *{text-wrap-mode:wrap!important}
.pg-fig-cap .pg-fig-probe{position:absolute;top:0;left:0;visibility:hidden;pointer-events:none}
.pg-fig-cap .pg-fig-probe span{display:inline-block;width:0;height:0}
.pg-fig-cap .pg-fig-text{display:inline-block;vertical-align:top;max-width:100%;text-align:justify;text-align-last:left;outline:none;white-space:pre-wrap;min-height:1em;border-radius:2px}
.pg-fig-cap .pg-fig-text:focus{box-shadow:0 0 0 1.5px #2f6fd0}
.pg-fig-cap .pg-fig-text p{margin:0;padding:0;text-indent:0;white-space:pre-wrap}
.pg-fig-cap .pg-fig-text p::before{content:var(--pg-fig-label,"");font-style:var(--pg-cap-head-style,normal);font-weight:var(--pg-cap-head-weight,400)}
.pg-fig-cap .pg-fig-text .pw-atom{font-family:var(--pw-font-mono),monospace;font-size:.9em;color:#14325c}
.pg-hard-wrap .pg-hard-line{z-index:2}
.pg-root[data-reading] .pg-fig-cap{position:static}
.pg-hard-wrap .pg-fig-bar{display:none;position:absolute;bottom:100%;right:0;margin-bottom:2px;max-width:100%;box-sizing:border-box;flex-wrap:wrap;justify-content:flex-end;z-index:3;gap:2px;align-items:center;padding:2px;background:#fff;border-radius:3px;box-shadow:0 0 0 1px #9db4d6,0 2px 6px rgb(0 0 0 / 15%);font:400 12px/1.4 var(--pw-font-sans,system-ui),sans-serif;color:#1d2a3a;text-indent:0;white-space:nowrap;word-spacing:normal}
.pg-hard-wrap.ProseMirror-selectednode .pg-fig-bar,.pg-hard-wrap .pg-fig-bar:focus-within{display:flex}
.pg-hard-wrap.pg-hard-open .pg-fig-bar:not(:focus-within){display:none}
/* The bar sits above the figure, outside its crop: the block lets it out while it is shown. */
.pg-hard-wrap.ProseMirror-selectednode:has(>.pg-hard>.pg-fig-bar),.pg-hard-wrap:has(>.pg-hard>.pg-fig-bar:focus-within){content-visibility:visible!important;overflow:visible!important;contain:size layout style!important;clip-path:none!important}
.pg-fig-bar button,.pg-fig-bar select,.pg-fig-bar input{font:inherit;color:inherit;margin:0;padding:1px 6px;border:1px solid #9db4d6;border-radius:2px;background:#f4f7fb}
.pg-fig-bar button:focus-visible,.pg-fig-bar select:focus-visible,.pg-fig-bar input:focus-visible{outline:2px solid #146ee0;outline-offset:1px}
.pg-fig-bar label{display:flex;align-items:center;gap:3px}
.pg-fig-bar input{width:14em;max-width:100%;box-sizing:border-box;background:#fff}
.pg-fig-bar .pg-fig-desc{max-width:11em;overflow:hidden;text-overflow:ellipsis}
.pg-fig-said{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
`;

export type FigureEnv = {
  bridge: Bridge;
  /** The page's editor, and where the figure is in it now. */
  view: EditorView;
  getPos: () => number | undefined;
  editable(): boolean;
  run?(command: Command): Promise<CommandResult>;
  say?(message: string): void;
  undo?: { undo(): void; redo(): void; stop?(): void };
  /** What the PDF calls it: "Figure 1" (hard.ts `printedName`). */
  printed(): string;
  /** Open its LaTeX under the picture, as Enter does. */
  openLatex(): void;
  /** The keyboard back to the page: the figure selected, or the text after (before) it. */
  select(): void;
  /** The figure is the page's selection, with nothing said and the keyboard left where it is. */
  hold(): void;
  leave(dir: 1 | -1): void;
  /** Its height may have changed: the layout is made again. */
  resize(): void;
  /** Said with each change made from the bar, and kept until it is in. */
  made?(): void;
};

/** Where the printed caption is on the figure's picture: its rectangle, in points. */
export type CaptionPlace = {
  printed: PrintedCaption;
  rect: { y: number; h: number };
  /** CSS pixels to a point. */
  px: number;
  /**
   * The figure is as the build printed it. Its caption is then set over the printed one only in
   * as many lines as the PDF has: in more (a macro drawn as its LaTeX, wider than what TeX set),
   * the figure would be taller than its picture, over the text the build set under it (P15b, a
   * float set where the build set it), so the PDF's own caption shows, until the person asks for
   * the caption (the bar's Caption button).
   */
  fresh?: boolean;
};

/**
 * Make a change of a figure's or table's LaTeX, `part` of it, as one command that names the
 * bytes it expects; false if it was not made (said). `what` names it: "figure", "table".
 */
export async function blockChange(
  env: FigureEnv,
  part: { at: number; end: number; insert: string },
  what: string,
): Promise<boolean> {
  const pos = env.getPos();
  if (!env.editable() || !env.run || pos === undefined || env.view.isDestroyed) return false;
  const c = env.bridge.atomCommand(env.view.state, pos, part.insert, part);
  if (!c) {
    env.say?.('That has moved. Edit it in the source.');
    return false;
  }
  try {
    const result = await env.run(c);
    if (result === 'conflict') {
      env.say?.(`Someone changed this ${what} meanwhile. Look again, then try again.`);
      return false;
    }
  } catch {
    env.say?.('That edit could not be made. Check the connection and try again.');
    return false;
  }
  env.made?.();
  return true;
}

let made = 0;

/**
 * The parts a figure has beyond its picture: the caption over the printed one, the bar, and what
 * describes it. `host` is the box its picture is drawn in (hard.ts's root): the caption is set in
 * it, from its top, where the PDF has it.
 */
export class Figure {
  readonly bar: HTMLElement;
  /** The text that describes the figure (its picture's description), for `aria-describedby`. */
  readonly said: HTMLElement;
  private readonly cap: HTMLElement;
  private readonly probe: HTMLElement;
  private part: PartEditor | null = null;
  private place: CaptionPlace | null = null;
  private label = '';
  private extraPx = 0;
  /** The caret has been in the caption, or the person asked for it (`focusCaption`): it is not
   * taken away for the PDF's. */
  private asked = false;
  private dead = false;
  private readonly latexButton: HTMLButtonElement;
  private readonly captionButton: HTMLButtonElement;
  private readonly placement: HTMLSelectElement;
  private readonly describe: HTMLButtonElement;
  private readonly removeButton: HTMLButtonElement;
  private field: HTMLInputElement | null = null;

  private readonly env: FigureEnv;
  private readonly host: HTMLElement;
  private src: string;

  constructor(env: FigureEnv, host: HTMLElement, src: string) {
    this.env = env;
    this.host = host;
    this.src = src;
    const id = ++made;
    this.cap = document.createElement('div');
    this.cap.className = 'pg-fig-cap';
    this.cap.hidden = true;
    // A press in the caption is the caption's: not a press beside the text (view.ts), nor one on
    // the picture (hardview.ts).
    this.cap.addEventListener('mousedown', (e) => e.stopPropagation());
    this.probe = document.createElement('div');
    this.probe.className = 'pg-fig-probe';
    this.probe.setAttribute('aria-hidden', 'true');
    this.probe.append(document.createElement('span'));
    this.cap.append(this.probe);

    this.said = document.createElement('span');
    this.said.className = 'pg-fig-said';
    this.said.id = `pg-fig-said-${id}`;

    this.bar = document.createElement('div');
    this.bar.className = 'pg-fig-bar';
    this.bar.setAttribute('role', 'toolbar');
    this.bar.addEventListener('mousedown', (e) => e.stopPropagation());
    this.bar.addEventListener('keydown', (e) => this.barKey(e));
    const button = (text: string, name: string | null, act: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      if (name) b.setAttribute('aria-label', name);
      b.addEventListener('click', act);
      return b;
    };
    this.latexButton = button('LaTeX', null, () => env.openLatex());
    this.captionButton = button('Caption', null, () => this.focusCaption('end'));
    this.placement = document.createElement('select');
    const place = document.createElement('label');
    place.append('Placement', this.placement);
    this.placement.addEventListener('change', () => void this.setPlacement(this.placement.value));
    this.describe = button('Description', null, () => this.openDescription());
    this.describe.classList.add('pg-fig-desc');
    this.removeButton = button('Remove', 'Remove figure', () => this.remove());
    this.bar.append(this.latexButton, this.captionButton, place, this.describe, this.removeButton);
    host.append(this.cap, this.bar, this.said);
    this.read(src);
  }

  /** Whether an event's target is one of its parts (not the page's to handle). */
  contains(target: EventTarget | null): boolean {
    return target instanceof Node && (this.cap.contains(target) || this.bar.contains(target));
  }

  /** The caption's words as shown, or null where the PDF's own caption is shown. */
  captionText(): string | null {
    return this.part && !this.cap.hidden ? this.part.view.state.doc.textContent : null;
  }

  /** Its accessible name: its caption's head as printed and its words as they are now. */
  name(): string | null {
    const text = this.captionText();
    return text === null ? null : `${this.label} ${text}`.trim();
  }

  /** How much taller than its picture the caption makes it, in pixels. */
  extra(): number {
    return this.extraPx;
  }

  /** The block's LaTeX changed (an edit here, a co-author's, an undo): what is shown follows. */
  update(src: string) {
    if (src === this.src) return;
    this.src = src;
    this.read(src);
    // A change made from the bar made the block again, and the page's selection with it: the
    // figure is selected again while the bar has the keyboard, so that the bar stays.
    if (this.bar.contains(document.activeElement))
      queueMicrotask(() => !this.dead && this.env.hold());
    if (this.part && !this.part.sync()) this.show(null);
    this.measure();
  }

  /**
   * Set the caption over the one the PDF printed (`place`), or take it away (null): the PDF's own
   * caption shows. Only where the parser reads the caption as words.
   */
  show(place: CaptionPlace | null) {
    if (this.dead) return;
    const note = place ? this.captionNow() : null;
    if (!place || !note) {
      this.place = null;
      if (!this.cap.hidden) {
        this.cap.hidden = true;
        this.measure();
      }
      this.captionButton.hidden = true;
      return;
    }
    this.place = place;
    if (!this.part) {
      this.part = partEditor(
        {
          bridge: this.env.bridge,
          now: () => this.captionNow(),
          editable: () => this.env.editable(),
          say: this.env.say,
          undo: this.env.undo,
          label: 'Caption',
          className: 'pg-fig-text',
          live: () => !this.dead,
          exit: (how) => this.exit(how),
          applied: () => this.measure(),
        },
        note,
      );
      const view = this.part.view;
      this.cap.append(view.dom);
      view.dom.addEventListener('focus', () => this.focused());
    } else this.part.sync();
    this.captionButton.hidden = false;
    this.cap.hidden = false;
    this.label = place.printed.label;
    this.part.view.dom.style.setProperty('--pg-fig-label', JSON.stringify(`${this.label} `));
    this.part.view.dom.setAttribute('aria-label', `Caption of ${this.env.printed()}`);
    this.read(this.src);
    this.measure();
  }

  /** Tab on the selected figure: the keyboard goes to the bar's first button. */
  enterBar(): boolean {
    if (this.dead) return false;
    this.latexButton.focus();
    return document.activeElement === this.latexButton;
  }

  /** Put the caret in the caption, at one end. */
  focusCaption(at: 'start' | 'end'): boolean {
    if (!this.part || !this.place) return false;
    // Where the PDF's own caption shows for this one (`measure`), it is set over it again.
    this.asked = true;
    if (this.cap.hidden) {
      this.cap.hidden = false;
      this.measure();
    }
    this.part.focus(at);
    return true;
  }

  destroy() {
    this.dead = true;
    this.part?.view.destroy();
    this.cap.remove();
    this.bar.remove();
    this.said.remove();
  }

  // ---- inside --------------------------------------------------------------------------------

  private captionNow() {
    const pos = this.env.getPos();
    const { view } = this.env;
    return pos === undefined || view.isDestroyed
      ? null
      : this.env.bridge.floatPart(view.state, pos, 'caption');
  }

  /** What the bar and the description say, from the LaTeX as it is. */
  private read(src: string) {
    const name = this.env.printed();
    this.bar.setAttribute('aria-label', name);
    // Placement: the choices, and the one written (or the letters as written, where they are not
    // one of them).
    const p = placementOf(src);
    const value = p?.value ?? '';
    const options = PLACES.map((o) => [o.value, o.name] as const);
    if (p && !PLACES.some((o) => o.value === value))
      options.push([value, `As written: [${value}]`]);
    const now = [...this.placement.options].map((o) => `${o.value}\0${o.text}`).join('\n');
    const want = options.map(([v, n]) => `${v}\0${n}`).join('\n');
    if (now !== want) {
      this.placement.replaceChildren(
        ...options.map(([v, n]) => {
          const o = document.createElement('option');
          o.value = v;
          o.textContent = n;
          return o;
        }),
      );
    }
    this.placement.value = value;
    this.placement.disabled = !p || !this.env.editable();
    // The description of the first picture.
    const g = this.graphic();
    this.describe.hidden = !g;
    const alt = g?.alt?.text.trim() ?? '';
    this.describe.textContent = alt ? `Description: ${alt}` : 'Description: none yet';
    this.said.textContent = !g ? '' : alt ? alt : 'No description of the picture yet.';
    this.removeButton.hidden = !this.env.editable();
  }

  private graphic(): Graphic | null {
    return floatParts(this.src)?.graphics[0] ?? null;
  }

  /** The caption's room: over the printed caption, from its first line, and what it adds. */
  private measure() {
    const p = this.place;
    let extra = 0;
    if (p && !this.cap.hidden) {
      // In the size the PDF printed it in, on TeX's usual baselines for that size.
      const size = p.printed.size * p.px;
      const lineH = 1.2 * size;
      this.cap.style.fontSize = `${size}px`;
      this.cap.style.lineHeight = `${lineH}px`;
      // Its first line's baseline where the PDF has it: the probe is a line of the same type,
      // and where its baseline falls in it is where the caption's first one does.
      const base = this.probe.firstElementChild as HTMLElement;
      const top = (p.printed.baseline - p.rect.y) * p.px - base.offsetTop;
      const room = p.rect.h * p.px - top;
      this.cap.style.top = `${Math.round(top * 100) / 100}px`;
      this.cap.style.minHeight = `${Math.max(0, room)}px`;
      const text = this.part!.view.dom;
      const rows = Math.round(text.offsetHeight / lineH);
      // Until the person asks for it (the bar's Caption button): then it is theirs to edit, as tall
      // as it is.
      if (p.fresh && rows > p.printed.lines && !this.asked) this.cap.hidden = true;
      else extra = Math.max(0, rows - p.printed.lines) * lineH;
    }
    this.host.style.paddingBottom = extra ? `${extra}px` : '';
    if (Math.abs(extra - this.extraPx) >= 0.5) {
      this.extraPx = extra;
      this.env.resize();
    }
  }

  /** The caret came into the caption: the figure is the page's selection, quietly. */
  private focused() {
    this.asked = true;
    this.env.hold();
    // What is typed in the caption is an undo step of its own.
    this.env.undo?.stop?.();
  }

  /** The keys that leave the caption: back to the figure, or to the text after it. */
  private exit(how: MiniExit) {
    if (how === 'blur') return true;
    this.env.undo?.stop?.();
    queueMicrotask(() => {
      if (how === 'after') this.env.leave(1);
      else this.env.select();
    });
    return true;
  }

  private barKey(e: KeyboardEvent) {
    // The bar's keys are its own: not the page's (keys.ts, hardview.ts).
    e.stopPropagation();
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    if (this.field) return this.closeDescription(true);
    this.env.select();
  }

  private change(part: { at: number; end: number; insert: string }): Promise<boolean> {
    return blockChange(this.env, part, 'figure');
  }

  private async setPlacement(value: string) {
    const e = placementEdit(this.src, value);
    if (!e) return;
    const name = this.env.printed();
    if (await this.change(e)) {
      const said = PLACES.find((o) => o.value === value)?.said ?? `[${value}]`;
      this.env.say?.(`${name} is placed ${said}.`);
    } else this.read(this.src);
  }

  private openDescription() {
    const g = this.graphic();
    if (!g || this.field || !this.env.editable()) return;
    const input = document.createElement('input');
    input.type = 'text';
    input.spellcheck = true;
    input.value = g.alt?.text.trim() ?? '';
    input.setAttribute('aria-label', `Description of ${g.target.text}`);
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      e.stopPropagation();
      void this.applyDescription(input.value);
    });
    input.addEventListener('blur', () => {
      if (this.field === input) this.closeDescription(false);
    });
    this.field = input;
    this.describe.hidden = true;
    this.describe.after(input);
    input.focus();
    input.select();
  }

  private closeDescription(focus: boolean) {
    const input = this.field;
    if (!input) return;
    this.field = null;
    this.describe.hidden = !this.graphic();
    // The keyboard goes to the button before the field goes: it stays in the bar.
    if (focus) this.describe.focus();
    input.remove();
  }

  private async applyDescription(text: string) {
    const g = this.graphic();
    if (!g) return this.closeDescription(true);
    if (!text.trim()) {
      this.env.say?.('Type a description, or press Escape.');
      return;
    }
    if (text.trim() === (g.alt?.text.trim() ?? '')) return this.closeDescription(true);
    const e = altEdit(g, text);
    if (!e) {
      this.env.say?.('A description cannot hold { } % # ] or a backslash. Say it in plain words.');
      return;
    }
    const name = this.env.printed();
    const field = this.field;
    if (await this.change({ at: e.at, end: e.at + e.length, insert: e.insert })) {
      if (this.field === field) this.closeDescription(true);
      this.env.say?.(`The description of ${name} is saved.`);
    }
  }

  /** Remove: the whole figure goes, said, as one undo step; the keyboard to the text after it. */
  private remove() {
    const { env } = this;
    const pos = env.getPos();
    if (!env.editable() || pos === undefined || env.view.isDestroyed) return;
    const { view } = env;
    const node = view.state.doc.nodeAt(pos);
    if (!node) return;
    const name = env.printed();
    const before = view.state.doc;
    env.undo?.stop?.();
    view.focus();
    view.dispatch(
      view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)).deleteSelection(),
    );
    env.undo?.stop?.();
    if (view.state.doc !== before) env.say?.(`${name} deleted. Undo brings it back.`);
  }
}
