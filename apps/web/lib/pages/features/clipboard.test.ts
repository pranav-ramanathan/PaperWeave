import { LATEX_TYPE } from '@paperweave/bridge';
import type { Fragment, Node as PMNode, Slice } from '@tiptap/pm/model';
import { AllSelection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { replica, textblocks } from '../../../../../packages/bridge/src/harness';
import type { FeatureEnv } from '../feature';
import { clipboard, printedText } from './clipboard';

function renderFragment(fragment: Fragment): string {
  let html = '';
  fragment.forEach((node: PMNode) => {
    if (node.isText) {
      html += node.text ?? '';
      return;
    }
    if (node.type.name === 'paragraph') html += `<p>${renderFragment(node.content)}</p>`;
    else if (node.type.name === 'heading')
      html += `<h${Math.min(node.attrs.level + 1, 6)}>${renderFragment(node.content)}</h${Math.min(node.attrs.level + 1, 6)}>`;
    else if (node.isAtom)
      html += node.isInline
        ? `<span class="pw-atom pw-${node.type.name}">${node.attrs.src ?? ''}</span>`
        : `<div class="pw-atom pw-${node.type.name}">${node.attrs.src ?? ''}</div>`;
    else html += renderFragment(node.content);
  });
  return html;
}

function mountClipboard(src: string) {
  const r = replica(src);
  const undo = new Y.UndoManager(r.ytext);
  const plugin = clipboard.mount({
    bridge: r.bridge,
    editable: () => true,
    source: { undo },
  } as unknown as FeatureEnv).plugins![0]!;
  const view = {
    get state() {
      return r.state;
    },
    dispatch: r.dispatch,
    domObserver: { forceFlush() {}, flush() {} },
    nodeDOM: () => null,
    serializeForClipboard: (slice: Slice) => ({
      dom: { innerHTML: renderFragment(slice.content) },
      text: slice.content.textBetween(0, slice.content.size, '\n\n'),
    }),
  } as unknown as EditorView;
  return { r, undo, plugin, view };
}

function fireCopy(plugin: ReturnType<typeof mountClipboard>['plugin'], view: EditorView) {
  const store = new Map<string, string>();
  const event = {
    type: 'copy',
    preventDefault: vi.fn(),
    clipboardData: {
      clearData: () => store.clear(),
      setData: (type: string, value: string) => store.set(type, value),
      getData: (type: string) => store.get(type) ?? '',
    },
  } as unknown as ClipboardEvent;
  const handled = plugin.props.handleDOMEvents!.copy!.call(plugin, view, event);
  return { handled, store, event };
}

describe('pages clipboard', () => {
  test('Cmd+A copy omits hidden preamble, end-document, labels, and private % comments from external text and HTML', () => {
    const src = [
      '\\documentclass{article}',
      '% INTERNAL REVIEW NOTE',
      '\\begin{document}',
      '',
      '% PRIVATE BLOCK COMMENT',
      '',
      '\\section{Introduction}',
      '\\label{sec:intro}',
      '',
      'Visible% INLINE SECRET',
      'body text.',
      '',
      '\\bibliographystyle{plain}',
      '\\end{document}',
      '',
    ].join('\n');
    const { r, undo, plugin, view } = mountClipboard(src);
    r.dispatch(r.state.tr.setSelection(new AllSelection(r.state.doc)));

    const plain = printedText(view, r.state.selection.from, r.state.selection.to);
    expect(plain).toBe('Introduction\n\nVisible body text.');

    const { handled, store } = fireCopy(plugin, view);
    undo.destroy();
    expect(handled).toBe(true);
    const text = store.get('text/plain') ?? '';
    const html = store.get('text/html') ?? '';
    for (const secret of [
      '\\documentclass',
      'INTERNAL REVIEW NOTE',
      'PRIVATE BLOCK COMMENT',
      'INLINE SECRET',
      '\\label{sec:intro}',
      '\\bibliographystyle',
      '\\end{document}',
    ]) {
      expect(text).not.toContain(secret);
      expect(html).not.toContain(secret);
    }
    expect(text).toBe('Introduction\n\nVisible body text.');
    expect(html).toContain('Introduction');
    expect(html).toContain('Visible body text.');
    expect(store.has(LATEX_TYPE)).toBe(false);
  });

  test('internal LaTeX clipboard still preserves supported LaTeX while filtering external HTML/text', () => {
    const src = [
      '\\documentclass{article}',
      '\\begin{document}',
      '',
      'Alpha $x + 1$.',
      '',
      '% PRIVATE COMMENT',
      '',
      'Bravo.',
      '',
      '\\end{document}',
      '',
    ].join('\n');
    const { r, undo, plugin, view } = mountClipboard(src);
    const tbs = textblocks(r);
    r.select(tbs[0].start, tbs[1].start + tbs[1].size);

    const { handled, store } = fireCopy(plugin, view);
    undo.destroy();
    expect(handled).toBe(true);
    expect(store.get(LATEX_TYPE)).toContain('Alpha $x + 1$.');
    expect(store.get(LATEX_TYPE)).toContain('Bravo.');
    expect(store.get('text/plain')).toBe('Alpha $x + 1$.\n\nBravo.');
    expect(store.get('text/plain')).not.toContain('PRIVATE COMMENT');
    // Visible HTML omits the hidden comment block while keeping the internal data attribute.
    const html = store.get('text/html') ?? '';
    expect(html).toContain('data-pw-latex=');
    expect(html.replace(/data-pw-latex="[^"]*"/, '')).not.toContain('PRIVATE COMMENT');
  });

  test('pasting LaTeX over a selection containing a macro definition is rejected without modifying source', () => {
    const src = 'Text \\newcommand{\\foo}{bar} end.\n';
    const { r, undo, plugin, view } = mountClipboard(src);
    const onReject = vi.fn();
    r.bridge.onReject = onReject;
    const tb = textblocks(r)[0];
    r.dispatch(
      r.state.tr.setSelection(TextSelection.create(r.state.doc, tb.start, tb.start + tb.size)),
    );

    const event = {
      clipboardData: {
        getData: (type: string) => (type === LATEX_TYPE ? '\\emph{new}' : ''),
      },
    } as ClipboardEvent;
    const handled = plugin.props.handlePaste!.call(
      plugin,
      view,
      event,
      r.state.selection.content(),
    );
    undo.destroy();
    expect(handled).toBe(true);
    expect(onReject).toHaveBeenCalledTimes(1);
    expect(r.src).toBe(src);
  });
});
