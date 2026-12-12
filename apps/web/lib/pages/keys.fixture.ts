import { schema } from '@paperweave/bridge';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { expect } from 'vitest';

const TEXT = 'aaaaaaaaa bbbbbbbbb ccccccccc';
const para = () => schema.node('paragraph', null, [schema.text(TEXT)]);
// Paragraph, box, paragraph, paragraph: their content at P0, P2 and P3; the box at BOX.
export const doc = schema.node('doc', null, [
  para(),
  schema.node('raw_block', { src: '\\begin{tikzpicture}' }),
  para(),
  para(),
]);

export const [P0, BOX, P2, P3] = [1, 31, 33, 64];

export const name = 'a fallback click switches the visual sides of the same wrapped caret';

export function check({
  keepSide,
  caretClick,
}: Pick<typeof import('./selection.ts'), 'keepSide' | 'caretClick'>) {
  const plugin = keepSide();
  const wrap = P0 + 10;
  const atWrap = TextSelection.create(doc, wrap);
  let state = EditorState.create({ doc, selection: atWrap, plugins: [plugin] });
  const document = {
    addEventListener() {},
    removeEventListener() {},
    getSelection: () => selection,
    createRange() {
      let top = 0;
      return {
        setStart: (node: Node) => (top = node === before ? 40 : 50),
        getClientRects: () => [{ top, bottom: top + 10 }],
      };
    },
  };
  const before = { nodeType: 3, ownerDocument: document } as unknown as Node;
  const after = { nodeType: 3, ownerDocument: document } as unknown as Node;
  const selection = {
    isCollapsed: true,
    focusNode: before,
    focusOffset: 1,
    collapse(node: Node, offset: number) {
      this.focusNode = node;
      this.focusOffset = offset;
    },
  };
  const view = {
    get state() {
      return state;
    },
    hasFocus: () => true,
    composing: false,
    dom: {
      ownerDocument: document,
      contains: (node: Node) => node === before || node === after,
      addEventListener() {},
      removeEventListener() {},
    },
    domAtPos: (_pos: number, side: number) =>
      side > 0 ? { node: after, offset: 0 } : { node: before, offset: 1 },
    domObserver: { disconnectSelection() {}, setCurSelection() {}, connectSelection() {} },
  } as unknown as EditorView;
  const pluginView = plugin.spec.view!(view);
  const apply = (tr: Parameters<EditorView['dispatch']>[0]) => {
    const previous = state;
    state = state.apply(tr);
    expect(state.selection.eq(previous.selection)).toBe(true);
    pluginView.update!(view, previous);
  };

  apply(state.tr.setSelection(atWrap));
  expect(selection.focusNode).toBe(before);
  apply(state.tr.setSelection(atWrap).setMeta(caretClick, { y: 55 }));
  expect(selection.focusNode).toBe(after);
  expect(selection.focusOffset).toBe(0);
  apply(state.tr.setSelection(atWrap).setMeta(caretClick, { y: 45 }));
  expect(selection.focusNode).toBe(before);
  expect(selection.focusOffset).toBe(1);
  pluginView.destroy?.();
}
