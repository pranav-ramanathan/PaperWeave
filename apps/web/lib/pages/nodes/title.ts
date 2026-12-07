import { argumentsOf, escape, parse } from '@paperweave/latex';

/** The text inside a title command, with its source range and explicit line breaks preserved. */
export function titleOf(source: string) {
  const fields = argumentsOf(source, /^\s*\\twocolumn\s*\[\s*\\icmltitle(?![a-zA-Z])/g);
  if (fields.length !== 1) return null;
  const field = fields[0]!;
  const parts = field.text.split(/(\\\\[ \t]*(?:\n[ \t]*)?)/);
  const lines: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const { blocks } = parse(parts[i]!.trim());
    const body = blocks[0]?.body;
    if (blocks.length !== 1 || body?.kind !== 'para') return null;
    let line = '';
    for (const p of body.pieces) {
      if (p.marks.length || !['text', 'esc', 'ws'].includes(p.k)) return null;
      line += p.k === 'esc' ? p.ch : p.k === 'ws' ? ' ' : body.text.slice(p.s, p.e);
    }
    lines.push(line);
  }
  return {
    at: field.at,
    end: field.end,
    text: lines.join('\n'),
    replacement(next: string) {
      return next
        .split('\n')
        .map((line, i) => {
          const before = i ? (parts[i * 2 - 1] ?? '\\\\\n') : '';
          const original = parts[i * 2];
          if (original === undefined) return before + escape(line);
          if (line === lines[i]) return before + original;
          const start = original.length - original.trimStart().length;
          const end = original.trimEnd().length;
          return before + original.slice(0, start) + escape(line) + original.slice(end);
        })
        .join('');
    },
  };
}
