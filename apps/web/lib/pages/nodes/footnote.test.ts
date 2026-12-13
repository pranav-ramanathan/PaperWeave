// A part typed in an editor of its own (title, cell, caption, note): leaving it by a click closes
// its undo step, so the text typed next is another step.
import { type Bridge, type Note, schema } from '@paperweave/bridge';
import { expect, test, vi } from 'vitest';
import { partEditor } from './footnote';

vi.mock('@tiptap/pm/view', () => ({
  EditorView: class {
    dom = new EventTarget();
  },
}));

test('a part losing the keyboard closes its undo step', () => {
  vi.stubGlobal('document', { createElement: () => ({}) });
  const stop = vi.fn();
  const doc = schema.nodes.doc!.create(
    null,
    schema.nodes.paragraph!.create(null, schema.text('x')),
  );
  const part = partEditor(
    {
      bridge: {} as Bridge,
      now: () => null,
      editable: () => true,
      undo: { undo: vi.fn(), redo: vi.fn(), stop },
      label: 'Title',
      className: 'x',
      live: () => true,
      exit: () => true,
    },
    { doc } as unknown as Note,
  );
  expect(stop).not.toHaveBeenCalled();
  part.view.dom.dispatchEvent(new Event('blur'));
  expect(stop).toHaveBeenCalledTimes(1);
});
