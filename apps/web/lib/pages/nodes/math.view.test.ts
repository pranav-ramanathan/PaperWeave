// A formula's node view and the editor's decorations on the same element (math.ts, `show`). The
// layout places a display by its block decoration's classes (`pg-b s<k>`, view.ts `decorate`),
// which ProseMirror puts on the node view's own element and touches again only when they change
// (prosemirror-view `patchAttributes` adds a class only if the last decoration lacked it). So when
// a formula is drawn after they are put on (first when it comes near the screen, again when the
// build's numbers arrive or its LaTeX changes) it must keep them:
// without them the display is drawn at the galley's corner, over the list above it, and its room
// on the page is left empty (CI: pages-pageone.spec.ts, "the gap after block 8", 45 px).
//
// There is no DOM in these tests, so the elements are a stand-in with just what the node view
// uses, and the screen is a stand-in that says when a formula comes near it. KaTeX cannot draw
// into the element, and the formula is drawn as its LaTeX: the same `show`.
import { schema } from '@paperweave/bridge';
import type { Bridge } from '@paperweave/bridge';
import type { EditorView } from '@tiptap/pm/view';
import { afterEach, beforeEach, expect, test } from 'vitest';
import * as Y from 'yjs';
import { setNumbers } from '../../numbers';
import { createMaths, type MathEnv } from './math';

class FakeElement {
  private tokens = new Set<string>();
  private attrs = new Map<string, string>();
  children: FakeElement[] = [];
  style: Record<string, string> = {};
  textContent = '';
  title = '';
  nonce = '';
  readonly tagName: string;
  constructor(tagName: string) {
    this.tagName = tagName;
  }
  get className() {
    return [...this.tokens].join(' ');
  }
  set className(v: string) {
    this.tokens = new Set(v.split(/\s+/).filter(Boolean));
  }
  readonly classList = {
    add: (...names: string[]) => names.forEach((n) => this.tokens.add(n)),
    remove: (...names: string[]) => names.forEach((n) => this.tokens.delete(n)),
    contains: (name: string) => this.tokens.has(name),
    toggle: (name: string, on = !this.tokens.has(name)) => {
      if (on) this.tokens.add(name);
      else this.tokens.delete(name);
      return on;
    },
  };
  setAttribute(name: string, value: string) {
    this.attrs.set(name, String(value));
  }
  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
  }
  append(...nodes: FakeElement[]) {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes: FakeElement[]) {
    this.children = [...nodes];
  }
  remove() {}
}

const globals = globalThis as unknown as Record<string, unknown>;
const saved = {
  document: globals.document,
  window: globals.window,
  IntersectionObserver: globals.IntersectionObserver,
};

/** The elements being watched for coming near the screen, and how each is told. */
let watched: { target: FakeElement; tell: IntersectionObserverCallback }[] = [];
/** Every watched element comes near the screen. */
const nearScreen = () =>
  watched
    .splice(0)
    .forEach(({ target, tell }) =>
      tell([{ target, isIntersecting: true } as never], {} as IntersectionObserver),
    );

beforeEach(() => {
  globals.document = {
    createElement: (tag: string) => new FakeElement(tag),
    head: new FakeElement('head'),
  };
  globals.window = globalThis;
  watched = [];
  globals.IntersectionObserver = class {
    private readonly tell: IntersectionObserverCallback;
    constructor(tell: IntersectionObserverCallback) {
      this.tell = tell;
    }
    observe(target: FakeElement) {
      watched.push({ target, tell: this.tell });
    }
    unobserve(target: FakeElement) {
      watched = watched.filter((w) => w.target !== target);
    }
    disconnect() {}
  };
});

afterEach(() => {
  setNumbers({ labels: {}, known: false, stale: false });
  globals.document = saved.document;
  globals.window = saved.window;
  globals.IntersectionObserver = saved.IntersectionObserver;
});

function maths() {
  const env: MathEnv = {
    root: new FakeElement('div') as unknown as HTMLElement,
    nonce: '',
    bridge: {} as Bridge,
    ytext: new Y.Doc().getText('main.tex'),
    editable: () => true,
    source: () => 0,
    lineH: 27,
    colW: 400,
    version: () => 0,
    resize: () => {},
  };
  return createMaths(env);
}

const SRC = '\\begin{equation}\\label{eq:latency} L = t_{persist} + t_{ack}. \\end{equation}';

test('a display drawn again keeps the classes the editor put on it', () => {
  const m = maths();
  const node = schema.nodes.math_block.create({ src: SRC });
  const nv = m.nodeViews.math_block(node, {} as EditorView, () => undefined);
  const dom = nv.dom as unknown as FakeElement;
  // What the block decoration gives it, once (prosemirror-view, applyOuterDeco).
  dom.classList.add('pg-b', 's0');
  nv.selectNode?.();

  // It comes near the screen: drawn for the first time, after the decoration was put on.
  nearScreen();
  expect(dom.textContent, 'it is drawn').toBe(SRC);
  for (const name of ['pg-b', 's0', 'ProseMirror-selectednode', 'pw-m', 'pw-m-d'])
    expect(dom.classList.contains(name), name).toBe(true);

  // The build's numbers arrive: the display is drawn again with its number.
  setNumbers({ labels: { 'eq:latency': { number: '1', page: '1' } }, known: true, stale: true });
  const kept = ['pg-b', 's0', 'ProseMirror-selectednode', 'pw-m', 'pw-m-d', 'pw-stale'];
  for (const name of kept) expect(dom.classList.contains(name), name).toBe(true);

  // Its LaTeX changes (a co-author): drawn again, still in its place.
  nv.update!(schema.nodes.math_block.create({ src: 'x^2' }), [], {} as never);
  expect(dom.textContent, 'it is drawn again').toBe('x^2');
  for (const name of ['pg-b', 's0', 'pw-m', 'pw-m-d'])
    expect(dom.classList.contains(name), name).toBe(true);
  m.destroy();
});

test('an inline formula drawn again keeps the classes the editor put on it', () => {
  const m = maths();
  const node = schema.nodes.math_inline.create({ src: 'x^2' });
  const nv = m.nodeViews.math_inline(node, {} as EditorView, () => undefined);
  const dom = nv.dom as unknown as FakeElement;
  dom.classList.add('pg-l');
  nearScreen();
  nv.update!(schema.nodes.math_inline.create({ src: 'y^2' }), [], {} as never);
  expect(dom.textContent, 'it is drawn again').toBe('y^2');
  for (const name of ['pg-l', 'pw-m', 'pw-m-i'])
    expect(dom.classList.contains(name), name).toBe(true);
  m.destroy();
});

// G1-F25: an `equation` with no label carries its number on a label of this file's own
// (`pw-own`). Where the formula cannot be drawn and is shown as its LaTeX, the LaTeX shown is the
// paper's, which has no such label (a tester read `\label{pw-own}` on the page), and the formula
// is known as one shown as its LaTeX by the LaTeX the paper has.
test('an unlabelled equation shown as its LaTeX shows the paper’s LaTeX, not the label that carries its number', () => {
  const src = '\\begin{equation}\n  a &= b \\\\\n  &= c\n\\end{equation}';
  const ytext = new Y.Doc().getText('main.tex');
  ytext.insert(0, `\\documentclass{article}\n\\begin{document}\n${src}\n\\end{document}\n`);
  const at = ytext.toString().indexOf(src);
  const env: MathEnv = {
    root: new FakeElement('div') as unknown as HTMLElement,
    nonce: '',
    bridge: {
      atomCommand: () => ({ from: Y.createRelativePositionFromTypeIndex(ytext, at) }),
    } as unknown as Bridge,
    ytext,
    editable: () => true,
    source: () => 0,
    lineH: 27,
    colW: 400,
    version: () => 0,
    resize: () => {},
  };
  const m = createMaths(env);
  const node = schema.nodes.math_block.create({ src });
  const nv = m.nodeViews.math_block(node, { state: {}, isDestroyed: false } as EditorView, () => 0);
  const dom = nv.dom as unknown as FakeElement;
  nearScreen();
  expect(dom.textContent).toBe(src);
  expect(dom.textContent).not.toContain('pw-own');
  expect(m.raw(src), 'known as shown as its LaTeX, by the paper’s LaTeX').toBe(true);
  m.destroy();
});
