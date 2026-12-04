// Syntax colours for the source editor (DESIGN 4.9). A small tokenizer over the lines on the
// screen, drawn as CodeMirror mark decorations with class names; the colours are variables in
// app/next/pages-source.css. It never changes the text, the line heights or the caret places.
// Per line: a `$$ ... $$` that spans lines colours only the lines that hold a dollar sign.
import { RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';

export type Kind = 'comment' | 'command' | 'heading' | 'env' | 'key' | 'math' | 'brace' | 'option';

export type Token = { from: number; to: number; kind: Kind };

const HEADING = /^(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?$/;
const KEYED =
  /^(?:[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref|eqref|autoref|cref|Cref|label|bibliography|input|include|includegraphics)\*?$/;
const ENVIRONMENT = /^(?:begin|end)$/;

/** The tokens of one line, as offsets within it. */
export function tokenizeLine(line: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  let math = false;
  let mathFrom = 0;
  // The argument of the last command: what the brace that follows it holds.
  let argKind: Kind | null = null;
  const closeMath = (to: number) => {
    if (to > mathFrom) out.push({ from: mathFrom, to, kind: 'math' });
    math = false;
  };
  while (i < line.length) {
    const c = line[i]!;
    if (c === '%') {
      if (math) closeMath(i);
      out.push({ from: i, to: line.length, kind: 'comment' });
      return out;
    }
    if (c === '\\') {
      const m = /^\\(?:([a-zA-Z@]+)\*?|.)/.exec(line.slice(i));
      const text = m ? m[0] : '\\';
      const name = m?.[1] ?? '';
      // Inside maths the commands stay maths-coloured, with the symbol commands in the maths hue.
      if (!math) {
        const kind: Kind = HEADING.test(name) ? 'heading' : 'command';
        out.push({ from: i, to: i + text.length, kind });
        argKind = ENVIRONMENT.test(name) ? 'env' : KEYED.test(name) ? 'key' : null;
      }
      i += text.length;
      continue;
    }
    if (c === '$') {
      const len = line[i + 1] === '$' ? 2 : 1;
      if (math) {
        closeMath(i + len);
      } else {
        math = true;
        mathFrom = i;
      }
      i += len;
      continue;
    }
    if (math) {
      i++;
      continue;
    }
    if (c === '[' && argKind === null) {
      // An option list: `\usepackage[utf8]{inputenc}`; only when it follows a command directly.
      const before = out[out.length - 1];
      const close = line.indexOf(']', i);
      if (before?.kind === 'command' && before.to === i && close > i) {
        out.push({ from: i, to: close + 1, kind: 'option' });
        i = close + 1;
        continue;
      }
    }
    if (c === '{' || c === '}') {
      out.push({ from: i, to: i + 1, kind: 'brace' });
      if (c === '{' && argKind) {
        const close = line.indexOf('}', i + 1);
        if (close > i + 1) {
          out.push({ from: i + 1, to: close, kind: argKind });
          out.push({ from: close, to: close + 1, kind: 'brace' });
          i = close + 1;
          argKind = null;
          continue;
        }
      }
      argKind = null;
      i++;
      continue;
    }
    if (c === '[' || c === ']') {
      out.push({ from: i, to: i + 1, kind: 'brace' });
      i++;
      continue;
    }
    if (!/\s/.test(c)) argKind = null;
    i++;
  }
  if (math) closeMath(line.length);
  return out;
}

const marks: Record<Kind, Decoration> = {
  comment: Decoration.mark({ class: 'pw-src-comment' }),
  command: Decoration.mark({ class: 'pw-src-command' }),
  heading: Decoration.mark({ class: 'pw-src-heading' }),
  env: Decoration.mark({ class: 'pw-src-env' }),
  key: Decoration.mark({ class: 'pw-src-key' }),
  math: Decoration.mark({ class: 'pw-src-math' }),
  brace: Decoration.mark({ class: 'pw-src-brace' }),
  option: Decoration.mark({ class: 'pw-src-option' }),
};

function build(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  let done = -1;
  for (const { from, to } of view.visibleRanges) {
    let pos = Math.max(from, done + 1);
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      for (const t of tokenizeLine(line.text)) {
        builder.add(line.from + t.from, line.from + t.to, marks[t.kind]);
      }
      done = line.to;
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

/** The syntax colours, for the lines in view. */
export const latexHighlight = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = build(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);
