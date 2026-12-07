import { argumentsOf, escape, parse, type Span } from '@paperweave/latex';

/** Match conventional title declarations at the document level, including the preamble. */
export function titleFields(source: string): Span[] {
  const fields: Span[] = [];
  const add = (text: string, start: number) => {
    const [field] = argumentsOf(text, /^\\title(?![a-zA-Z@])/g);
    if (field) fields.push({ ...field, at: field.at + start, end: field.end + start });
  };
  // The preamble itself is a single block. Read its contents without the document opener so a
  // title inside e.g. a macro definition is owned by that definition, not mistaken for a field.
  for (const { body, start } of parse(source.replace(/\\begin\{document\}$/, '')).blocks) {
    if (body.kind === 'raw' && body.label === 'title') add(body.text, start);
    if (body.kind === 'para')
      for (const piece of body.pieces)
        if (piece.k === 'atom' && piece.type === 'raw' && !piece.marks.length)
          add(body.text.slice(piece.s, piece.e), start + piece.s);
  }
  return fields;
}

/** Plain text with the original source and line breaks from its single title argument. */
export function titleText(field: Span) {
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
    source: field.text,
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

/** The title in the opening span of a two-column document. */
export function titleOf(source: string) {
  const fields = argumentsOf(source, /^\s*\\twocolumn\s*\[\s*\\icmltitle(?![a-zA-Z])/g);
  return fields.length === 1 ? titleText(fields[0]!) : null;
}
