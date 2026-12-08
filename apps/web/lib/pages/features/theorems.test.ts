// The two fields of a theorem's head (theorems.ts `open`): the name between its brackets, and the
// LaTeX of its `\begin` line. What they save is checked as the picture of a block checks its LaTeX
// (hardview.ts `commit`): the line, read with its `\end`, stands alone and keeps its environment
// (`refusedBlock`), a comment may not hide the words after it on its line (`commentHides`), and
// a bare `%` taken for a percent sign is written `\%` (`escapePercents`). Saved as typed (P32
// review), each broke the build or hid the lemma's first words from it.
//
// There is no browser here: the text and the editor are the bridge's test replica, the head is a
// stand-in element with what the head uses, and its field a stand-in that holds what was typed.
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { replica } from '../../../../../packages/bridge/src/harness.ts';
import type { PagesFeature } from '../feature';
import type { MiniExit, MiniOptions } from '../mini-editor';

/** The head's field: what is typed in it, how it is left, and whether it is still open. */
const field = vi.hoisted(() => ({
  value: '',
  exit: (how: string): void => void how,
  open: false,
}));

vi.mock('../mini-editor', () => ({
  miniEditor: (o: MiniOptions) => {
    field.value = o.value;
    field.exit = (how) => o.onExit(how as MiniExit, {} as FocusEvent);
    field.open = true;
    return {
      dom: element('textarea'),
      value: () => field.value,
      focus() {},
      stay() {},
      set() {},
      destroy: () => void (field.open = false),
    };
  },
}));

type Element = Record<string, unknown> & {
  children: unknown[];
  listeners: Record<string, (e: unknown) => void>;
  closest: (s: string) => unknown;
};
function element(tag = 'div'): Element {
  const el: Element = {
    tagName: tag,
    children: [],
    style: {},
    className: '',
    textContent: '',
    classList: { add() {}, toggle() {}, remove() {} },
    listeners: {},
    setAttribute() {},
    append: (...c: unknown[]) => void el.children.push(...c),
    replaceChildren: (...c: unknown[]) => void (el.children = c),
    remove() {},
    get firstElementChild() {
      return el.children.find((c) => typeof c === 'object');
    },
    getBoundingClientRect: () => ({ width: 40 }),
    addEventListener: (t: string, f: (e: unknown) => void) => void (el.listeners[t] = f),
    querySelector: () => null,
    closest: () => null,
    offsetLeft: 0,
    offsetWidth: 0,
  };
  return el;
}

const globals = globalThis as unknown as Record<string, unknown>;
const saved = { document: globals.document, window: globals.window };
let theorems: PagesFeature;
beforeAll(async () => {
  globals.document = { createElement: element, head: element('head'), querySelector: () => null };
  globals.window = { setTimeout, clearTimeout };
  theorems = (await import('./theorems')).theorems;
});
afterAll(() => {
  globals.document = saved.document;
  globals.window = saved.window;
});

const SRC = '\\begin{lemma}[Zorn] Every chain has a bound.\n\\end{lemma}\n\nAfter.\n';
const REST = ' Every chain has a bound.\n\\end{lemma}\n\nAfter.\n';
const ALONE =
  'This cannot stand alone: a brace or an environment that does not close. Fix it here, press Escape again to drop it, or edit it in the source.';
const HIDES =
  'A comment at its end would hide the text after it on the same line. Edit it in the source.';

/** The lemma's head is clicked on its name or its word, `typed` put in its field, and left. */
async function typeIn(which: 'note' | 'begin', typed: string) {
  const r = replica(SRC);
  const said: string[] = [];
  const view = {
    get state() {
      return r.state;
    },
    isDestroyed: false,
    focus() {},
    dispatch: (tr: Parameters<typeof r.dispatch>[0]) => r.dispatch(tr),
    // The head is drawn at the start of the lemma's first words (block 1).
    posAtDOM: () => r.state.doc.child(0).nodeSize + 1,
  };
  const env = {
    frame: { lineH: 12, colW: 300, size: 10, indent: 15 },
    source: {
      path: 'main.tex',
      prose: [],
      ytext: r.ytext,
      say: (m: string) => void said.push(m),
      run: async (c: Parameters<typeof r.bridge.applyCommand>[0]) => r.bridge.applyCommand(c),
    },
    opts: { nonce: '', styles: undefined },
    root: element(),
    bridge: r.bridge,
    version: () => 1,
    view: () => view,
    editable: () => true,
    relayout() {},
  };
  const m = theorems.mount(env as never) as unknown as {
    plugins: { props: { decorations(s: unknown): { find(): Widget[] } } }[];
    destroy(): void;
  };
  type Widget = { from: number; type: { toDOM?(v: unknown, at: () => number): Element } };
  const head = m.plugins[0]!.props.decorations(r.state)
    .find()
    .find((d) => d.type.toDOM)!;
  const el = head.type.toDOM!(view, () => head.from);
  const target = element('span');
  if (which === 'note') target.closest = (s) => (s === '.pg-thm-note' ? target : null);
  el.listeners.mousedown!({ button: 0, target, preventDefault() {} });
  const leave = async (how: MiniExit) => {
    field.exit(how);
    await new Promise((done) => setTimeout(done, 0));
  };
  field.value = typed;
  await leave('blur');
  return { src: () => r.ytext.toString(), said: said.slice(1), leave, done: () => m.destroy() };
}

test("the \\begin line's field saves only what the picture of a block would", async () => {
  const cases: [typed: string, src: string, said: string[]][] = [
    // A comment: the lemma's first words, on its line, would be read as the comment.
    ['\\begin{lemma}[Zorn] % checked', SRC, [HIDES]],
    // A lone brace in the name, and another environment than its `\end`: the build stops.
    ['\\begin{lemma}[Zorn}]', SRC, [ALONE]],
    ['\\begin{theorem}[Zorn]', SRC, [ALONE]],
    // A percent sign, written as TeX reads one.
    [
      '\\begin{lemma}[50% rule]',
      `\\begin{lemma}[50\\% rule]${REST}`,
      ['\\% was written for the percent sign on line 1.'],
    ],
    ['\\begin{lemma}[Kuratowski]', `\\begin{lemma}[Kuratowski]${REST}`, []],
  ];
  for (const [typed, src, said] of cases) {
    const e = await typeIn('begin', typed);
    expect({ typed, src: e.src(), said: e.said }).toEqual({ typed, src, said });
    // Refused, it stays in its field to be fixed; Escape again drops it.
    expect(field.open).toBe(src === SRC);
    if (field.open) await e.leave('escape');
    expect([field.open, e.src()]).toEqual([false, src]);
    e.done();
  }
});

test('the name field saves only what stands between its brackets', async () => {
  const cases: [typed: string, src: string, said: string[]][] = [
    ['Zorn % checked', SRC, [HIDES]],
    ['Zorn\\', SRC, [ALONE]],
    [
      '50% rule',
      `\\begin{lemma}[50\\% rule]${REST}`,
      ['\\% was written for the percent sign on line 1.'],
    ],
    ['Kuratowski', `\\begin{lemma}[Kuratowski]${REST}`, []],
  ];
  for (const [typed, src, said] of cases) {
    const e = await typeIn('note', typed);
    expect({ typed, src: e.src(), said: e.said }).toEqual({ typed, src, said });
    e.done();
  }
});
