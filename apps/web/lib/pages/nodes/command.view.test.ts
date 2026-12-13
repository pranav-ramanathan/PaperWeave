import { schema } from '@paperweave/bridge';
import { EditorState, NodeSelection, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { expect, test, vi } from 'vitest';
import { createAtoms, type AtomEnv } from './command';
import { commandKind } from './rawcmd';

const fontSize = 40 / 3;
/** What an unboxed element measures: the width of its letters in the face drawn. */
let natural = 160;

class Element {
  className = '';
  classList = {
    add: (...names: string[]) => (this.className += ' ' + names.join(' ')),
    contains: (name: string) => this.className.split(/\s+/).includes(name),
    remove: (name: string) => {
      this.className = this.className
        .split(/\s+/)
        .filter((token) => token !== name)
        .join(' ');
    },
  };
  style = { width: '', getPropertyValue: () => '' };
  children: (Element | string)[] = [];
  value = '';
  readOnly = true;
  selectionStart = 0;
  selectionEnd = 0;
  listeners = new Map<string, (event?: object) => void>();
  append() {}
  remove() {}
  setAttribute() {}
  hasAttribute() {
    return false;
  }
  removeAttribute() {}
  addEventListener(type: string, listener: (event?: object) => void) {
    this.listeners.set(type, listener);
  }
  focus() {}
  setSelectionRange(from: number, to: number) {
    this.selectionStart = from;
    this.selectionEnd = to;
  }
  replaceChildren(...children: (Element | string)[]) {
    this.children = children;
  }
  isConnected = false;
  pinned = false;
  closest(selector: string) {
    return selector === '.pg-set' && this.pinned ? this : null;
  }
  getBoundingClientRect() {
    const { width } = this.style;
    return { width: width.endsWith('em') ? fontSize * parseFloat(width) : natural };
  }
}

test('a fitted URL keeps its room and closing it restores focus after a rebreak', async () => {
  const address = 'https://example.org';
  const src = '\\url{' + address + '}';
  const fit = 152;
  vi.stubGlobal('document', {
    createElement: () => new Element(),
    createTextNode: (text: string) => text,
    head: new Element(),
  });
  vi.stubGlobal('getComputedStyle', (dom: Element) => ({
    width: `${dom.getBoundingClientRect().width}px`,
  }));
  try {
    const printed = new Map([
      ['\\url{http://pages.example/}', { text: 'http://pages.example/', mono: true, em: 12.6 }],
    ]);
    const rewrite = vi.fn(() => ({ kind: 'test command' }));
    const run = vi.fn(async () => 'applied' as const);
    const pos = 5;
    let nodePosition: number | undefined = pos;
    let replaceOnResize = false;
    const atoms = createAtoms(
      {
        root: new Element() as unknown as HTMLElement,
        nonce: '',
        bridge: {
          atomCommand: () => ({}),
          rewriteCommand: rewrite,
        } as unknown as AtomEnv['bridge'],
        editable: () => true,
        run,
        source: (text) => text.length * 8.4,
        version: () => 0,
        resize: () => {
          if (replaceOnResize) nodePosition = undefined;
        },
        colW: 312,
      },
      [commandKind(() => printed)],
    );
    const node = schema.nodes.raw_inline.create({ src });
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        schema.text('Its '),
        node,
        schema.text(' nearby notes are kept at'),
      ]),
    ]);
    const state = EditorState.create({ doc, selection: NodeSelection.create(doc, pos) });
    const focus = vi.fn();
    const dispatch = vi.fn<(tr: Transaction) => void>();
    const view = {
      state,
      nodeDOM: () => mark,
      focus,
      dispatch,
    } as unknown as EditorView;
    const nodeView = atoms.sharedNodeViews.raw_inline(node, view, () => nodePosition)!;
    const mark = nodeView.dom as unknown as Element;
    try {
      expect(mark.classList.contains('pw-c-box')).toBe(true);
      const before = atoms.sharedWidths.raw_inline(node)!;
      expect(before).toBeCloseTo(fit, 2);

      const handled = atoms.plugin.props.handleDoubleClickOn!.call(
        atoms.plugin,
        view,
        pos,
        node,
        pos,
        { button: 0 } as MouseEvent,
        true,
      );
      expect(handled).toBe(true);
      const field = mark.children[0] as Element;
      expect(field.value).toBe(src);
      expect(field.readOnly).toBe(false);
      expect(field.selectionEnd).toBe(src.length);
      expect(parseFloat(field.style.width)).toBeCloseTo(before, 2);
      expect(atoms.sharedWidths.raw_inline(node)).toBeCloseTo(before, 2);

      field.value = '\\url{https://pages.example.org/a/longer/address}';
      field.listeners.get('input')!();
      expect(parseFloat(field.style.width)).toBeCloseTo(before, 2);
      expect(atoms.sharedWidths.raw_inline(node)).toBeCloseTo(before, 2);

      replaceOnResize = true;
      field.listeners.get('keydown')!({
        key: 'Enter',
        preventDefault() {},
        stopPropagation() {},
      });
      await vi.waitFor(() => expect(mark.classList.contains('pw-c-box')).toBe(true));
      expect(mark.classList.contains('pw-open')).toBe(false);
      expect(mark.classList.contains('pw-c-typeset')).toBe(true);
      expect(parseFloat(mark.style.width)).toBeCloseTo(fit / fontSize, 3);
      expect(rewrite).toHaveBeenCalledWith({}, field.value);
      expect(run).toHaveBeenCalledOnce();
      expect(nodePosition).toBeUndefined();
      expect(focus).toHaveBeenCalledOnce();
      const selection = dispatch.mock.lastCall?.[0].selection;
      expect(selection?.empty).toBe(true);
      expect(selection?.from).toBe(pos + node.nodeSize);
    } finally {
      atoms.destroy();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

/**
 * A command the line gives less room than its LaTeX needs: the line is counted at the room it was
 * laid out with while the field is open, and the field never makes the line wider (it wrapped the
 * line onto a row nothing counted, over the paragraph below).
 */
function openPrinted(printedEm: number, pinned = true) {
  const src = '\\ours{Samuel1959}';
  vi.stubGlobal('document', {
    createElement: () => new Element(),
    createTextNode: (text: string) => text,
    head: new Element(),
  });
  vi.stubGlobal('getComputedStyle', (dom: Element) => ({
    width: `${dom.getBoundingClientRect().width}px`,
  }));
  const printed = new Map([[src, { text: '(Samuel, 1959)', mono: false, em: printedEm }]]);
  const atoms = createAtoms(
    {
      root: new Element() as unknown as HTMLElement,
      nonce: '',
      bridge: { atomCommand: () => ({}) } as unknown as AtomEnv['bridge'],
      editable: () => true,
      run: vi.fn(async () => 'applied' as const),
      source: (text) => text.length * 8.4,
      version: () => 0,
      resize: () => {},
      colW: 312,
    },
    [commandKind(() => printed)],
  );
  const node = schema.nodes.raw_inline.create({ src });
  const doc = schema.nodes.doc.create(null, [
    schema.nodes.paragraph.create(null, [schema.text('As '), node, schema.text(' shows')]),
  ]);
  const state = EditorState.create({ doc, selection: NodeSelection.create(doc, 3) });
  const view = { state, nodeDOM: () => mark, focus() {}, dispatch() {} } as unknown as EditorView;
  const nodeView = atoms.sharedNodeViews.raw_inline(node, view, () => 3)!;
  const mark = nodeView.dom as unknown as Element;
  mark.pinned = pinned;
  const before = atoms.sharedWidths.raw_inline(node)!;
  atoms.plugin.props.handleDoubleClickOn!.call(
    atoms.plugin,
    view,
    3,
    node,
    3,
    { button: 0 } as MouseEvent,
    true,
  );
  const field = mark.children[0] as Element;
  return { atoms, node, mark, field, before, room: before };
}

test('an open command wider than its printed room scrolls inside it, not onto another row', () => {
  const open = openPrinted(8);
  try {
    expect(open.mark.classList.contains('pw-open')).toBe(true);
    expect(open.room).toBeCloseTo(8 * fontSize, 2);
    expect(parseFloat(open.field.style.width)).toBeCloseTo(open.room, 2);
    expect(open.atoms.sharedWidths.raw_inline(open.node)).toBeCloseTo(open.room, 2);
  } finally {
    open.atoms.destroy();
    vi.unstubAllGlobals();
    natural = 160;
  }
});

test('an open command printed narrower than a usable field keeps its printed room in the line', () => {
  natural = 20;
  const open = openPrinted(1.2);
  try {
    expect(open.mark.classList.contains('pw-open')).toBe(true);
    // The line counts what it was laid out with; the field stands over what follows.
    expect(open.atoms.sharedWidths.raw_inline(open.node)).toBeCloseTo(open.room, 2);
    expect(parseFloat(open.field.style.width)).toBeGreaterThan(open.room);
    expect(parseFloat(open.mark.style.width)).toBeCloseTo(open.room, 2);
  } finally {
    open.atoms.destroy();
    vi.unstubAllGlobals();
    natural = 160;
  }
});

test('an open command in an unpinned paragraph widens freely as typed', () => {
  natural = 60;
  const open = openPrinted(5, false);
  try {
    expect(open.mark.classList.contains('pw-open')).toBe(true);
    expect(parseFloat(open.field.style.width)).toBeGreaterThan(open.room);
    expect(open.mark.style.width).toBe('');
  } finally {
    open.atoms.destroy();
    vi.unstubAllGlobals();
    natural = 160;
  }
});
