import { escape } from '@paperweave/latex';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { afterEach, expect, test, vi } from 'vitest';
import { UndoManager } from 'yjs';
import { replica, textblocks } from '../../../../../packages/bridge/src/harness';
import type { FeatureEnv } from '../feature';
import { habits } from './habits';

afterEach(() => vi.unstubAllGlobals());

function typing(src = 'Before. After.\n') {
  const r = replica(src, undefined, { ligatures: true });
  const undo = new UndoManager(r.ytext, { trackedOrigins: new Set([r.bridge]) });
  const el = () => ({
    dataset: {},
    style: {},
    append() {},
    addEventListener() {},
    remove() {},
    replaceChildren() {},
    setAttribute() {},
    removeAttribute() {},
    closest: () => null,
  });
  vi.stubGlobal('document', { createElement: el, body: el() });
  vi.stubGlobal('window', { addEventListener() {}, innerWidth: 1000 });
  const say = vi.fn();
  const plugin = habits.mount({
    bridge: r.bridge,
    source: { ytext: r.ytext, undo, say },
    root: el(),
    editable: () => true,
  } as unknown as FeatureEnv).plugins![0]!;
  const at = textblocks(r)[0]!.start + 'Before.'.length;
  let state = EditorState.create({
    doc: r.state.doc,
    selection: TextSelection.create(r.state.doc, at),
    plugins: [plugin],
  });
  const view = {
    get state() {
      return state;
    },
    composing: false,
    dispatch(tr: Transaction) {
      const prev = state;
      if (!r.bridge.filter(tr, state)) return;
      state = state.apply(tr);
      mounted?.update?.(view, prev);
      r.bridge.applied(tr);
    },
    dom: el(),
    coordsAtPos: () => ({ left: 0, bottom: 0 }),
  } as unknown as EditorView;
  r.bridge.attach({ getState: () => state, dispatch: (tr) => view.dispatch(tr) });
  const mounted = plugin.spec.view?.(view);
  return {
    r,
    view,
    say,
    undo,
    type(text: string) {
      for (const char of text) {
        const head = state.selection.head;
        const insert = () => state.tr.insertText(char, head);
        if (!plugin.props.handleTextInput!.call(plugin, view, head, head, char, insert))
          view.dispatch(insert());
      }
    },
    commands() {
      const found: { src: string; marks: string[] }[] = [];
      state.doc.descendants((n) => {
        if (n.type.name === 'raw_inline')
          found.push({ src: n.attrs.src, marks: n.marks.map((m) => m.type.name) });
      });
      return found;
    },
  };
}

test.each([
  '\\url{https://example.org/A--B}',
  '\\url{https://example.org/a%20b}',
  '\\url{https://example.org/#part}',
  '\\href{https://example.org/a%20b}{A--B}',
  '\\verb|p  q|',
  '\\verb*!A--B!',
  '\\verb+\\{~ "$%} +',
  '\\lstinline|A--B|',
  '\\lstinline{x % y}',
])('keys make %s into an editable inline atom with its exact LaTeX', (src) => {
  const t = typing();
  t.type(` ${src.slice(0, -1)}`);
  expect(t.commands()).toEqual([]);
  t.type(`${src.at(-1)} next`);
  expect(t.commands()).toEqual([{ src, marks: [] }]);
  expect(t.r.src).toBe(`Before. ${src} next After.\n`);
});

test('a typed link inside typewriter text retains its mark and leaves the caret inside it', () => {
  const t = typing();
  const link = '\\href{https://example.org}{A--B}';
  t.type(` \\texttt{${link} code} next`);
  expect(t.commands()).toEqual([{ src: link, marks: ['texttt'] }]);
  expect(t.r.src).toBe(`Before. \\texttt{${link} code} next After.\n`);
});

test('unrecognized commands stay literal and keep their notice', () => {
  const t = typing();
  t.type(' \\unrecognized{x}');
  expect(t.commands()).toEqual([]);
  expect(t.r.src).toBe('Before. \\textbackslash{}unrecognized\\{x\\} After.\n');
  expect(t.say).toHaveBeenCalledWith(
    'Typed as text: \\unrecognized. Undo to remove it',
    expect.anything(),
  );
});

test('leaving a link after one argument keeps the incomplete command as text', () => {
  const t = typing();
  t.type(' \\href{https://example.org} next');
  expect(t.commands()).toEqual([]);
  expect(t.r.src).toBe('Before. \\textbackslash{}href\\{https://example.org\\} next After.\n');
  expect(t.say).toHaveBeenCalledWith(
    'Typed as text: \\href{https://example.org}. It still needs an argument',
    expect.anything(),
  );
});

test.each([
  ['texttt', '\\verb|a_b|'],
  ['emph', '\\verb*|a b|'],
  ['emph', '\\lstinline|x_%|'],
])('keeps %s’s verbatim text %s escaped in an argument', (mark, command) => {
  const t = typing();
  t.type(` \\${mark}{${command}} next`);
  expect(t.r.src).toBe(`Before. \\${mark}{${escape(command)}} next After.\n`);
  expect(t.commands()).toEqual([]);
});

test('keeps verbatim escaped in a heading argument', () => {
  const t = typing('\\section{Before. After.}\n');
  const command = '\\verb|x|';
  t.type(` ${command} next`);
  expect(t.r.src).toBe(`\\section{Before. ${escape(command)} next After.}\n`);
  expect(t.commands()).toEqual([]);
});

test('a style can close immediately after a literal verb command name', () => {
  const t = typing();
  t.type(' \\texttt{\\verb} next');
  expect(t.r.src).toBe('Before. \\texttt{\\textbackslash{}verb} next After.\n');
  expect(t.commands()).toEqual([]);
});

test('keeps verbatim escaped in a link label', () => {
  const t = typing();
  const command = '\\href{https://example.org/a%20b}{\\verb|x|}';
  t.type(` ${command} next`);
  expect(t.r.src).toBe(`Before. ${escape(command)} next After.\n`);
  expect(t.commands()).toEqual([]);
});

test.each([
  '\\url{https://example.org/a%20b}',
  '\\href{https://example.org/a%20b}{Go}',
  '\\url{https://example.org/#part}',
  '\\href{https://example.org/#part}{Go}',
])('keeps unsafe characters in %s escaped inside a style argument', (command) => {
  const t = typing();
  t.type(` \\texttt{${command}} next`);
  expect(t.r.src).toBe(`Before. \\texttt{${escape(command)}} next After.\n`);
  expect(t.commands()).toEqual([]);
});

test('promotes an escaped percent sign and fragment in a link inside typewriter text', () => {
  const t = typing();
  const command = '\\href{https://example.org/a\\%20b\\#part}{Go}';
  t.type(` \\texttt{${command}} next`);
  expect(t.r.src).toBe(`Before. \\texttt{${command}} next After.\n`);
  expect(t.commands()).toEqual([{ src: command, marks: ['texttt'] }]);
});

test('keeps an unescaped percent sign from commenting out a heading argument', () => {
  const t = typing('\\section{Before. After.}\n');
  const command = '\\url{https://example.org/a%20b}';
  t.type(` ${command} next`);
  expect(t.r.src).toBe(`\\section{Before. ${escape(command)} next After.}\n`);
  expect(t.commands()).toEqual([]);
});

test('uses the paper’s declared argument count for its own commands', () => {
  const preamble = '\\documentclass{article}\n\\newcommand{\\href}[1]{#1}\n\\begin{document}\n';
  const t = typing(`${preamble}Before. After.\n\\end{document}\n`);
  t.type(' \\href{Words} next');
  expect(t.r.src).toBe(`${preamble}Before. \\href{Words} next After.\n\\end{document}\n`);
  expect(t.commands()).toEqual([{ src: '\\href{Words}', marks: [] }]);
});

test.each(["'", '`', '"'])(
  'keeps %s verbatim delimiters and their literal contents',
  (delimiter) => {
    const t = typing();
    const command = `\\verb${delimiter}$x$${delimiter}`;
    t.type(` ${command} next`);
    expect(t.r.src).toBe(`Before. ${command} next After.\n`);
    expect(t.commands()).toEqual([{ src: command, marks: [] }]);
  },
);

test('a projected apostrophe and a literal curly quote are distinct in verbatim input', () => {
  const t = typing();
  const command = "\\verb'’$x$'";
  t.type(` ${command} next`);
  expect(t.r.src).toBe(`Before. ${command} next After.\n`);
  expect(t.commands()).toEqual([{ src: command, marks: [] }]);
});

test('does not promote a pasted delimiter and move the next key backwards', () => {
  const t = typing();
  const opening = '\\verb|';
  t.type(` ${opening}`);
  t.view.dispatch(t.view.state.tr.insertText('p|q'));
  t.type('| next');
  expect(t.r.src).toBe(`Before. ${escape(`${opening}p|q|`)} next After.\n`);
  expect(t.commands()).toEqual([]);
});

test('undo restores exactly the escaped typing before a command was promoted', () => {
  const t = typing();
  const command = '\\url{https://example.org/A--B}';
  t.type(` ${command}`);
  expect(t.r.src).toBe(`Before. ${command} After.\n`);
  t.undo.undo();
  expect(t.r.src).toBe(`Before. ${escape(command)} After.\n`);
  expect(t.commands()).toEqual([]);
  t.undo.redo();
  expect(t.r.src).toBe(`Before. ${command} After.\n`);
  expect(t.commands()).toEqual([{ src: command, marks: [] }]);
});
