import { schema } from '@paperweave/bridge';
import { EditorState, NodeSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { expect, test, vi } from 'vitest';
import { createAtoms, type AtomEnv } from './command';
import { commandKind } from './rawcmd';

test('opening a fitted URL leaves its field and the breaker the same room', async () => {
  const address = 'https://example.org';
  const src = '\\url{' + address + '}';
  const fit = 152;
  const fontSize = 40 / 3;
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
    getBoundingClientRect() {
      const { width } = this.style;
      return { width: width.endsWith('em') ? fontSize * parseFloat(width) : 160 };
    }
  }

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
        resize: () => {},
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
    const pos = 5;
    const state = EditorState.create({ doc, selection: NodeSelection.create(doc, pos) });
    const view = {
      state,
      nodeDOM: () => mark,
      focus() {},
      dispatch() {},
    } as unknown as EditorView;
    const nodeView = atoms.sharedNodeViews.raw_inline(node, view, () => pos)!;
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
    } finally {
      atoms.destroy();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
