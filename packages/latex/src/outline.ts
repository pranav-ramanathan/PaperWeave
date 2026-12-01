import { uncomment } from './graph.ts';
import { groupEnds } from './scan.ts';

export type OutlineHeading = { level: number; title: string; line: number; from: number };

const HEADING_LEVEL: Record<string, number> = {
  part: 1,
  chapter: 1,
  section: 1,
  subsection: 2,
  subsubsection: 3,
};

const HEADING_CMD = /\\(part|chapter|(?:sub){0,2}section)(?![a-zA-Z@])/g;

/**
 * Extract sectioning headings (`\part` through `\subsubsection`) from LaTeX source, ignoring
 * `%` comments and verbatim environments while preserving 1-based line numbers and exact
 * character offsets (`from`) into the original `source`.
 */
export function extractOutline(source: string): OutlineHeading[] {
  if (!source) return [];

  const live = uncomment(source);
  const n = live.length;
  const groupEnd = groupEnds(live, { escapes: true });
  const out: OutlineHeading[] = [];

  let line = 1;
  let lastOffset = 0;

  HEADING_CMD.lastIndex = 0;
  for (let m = HEADING_CMD.exec(live); m; m = HEADING_CMD.exec(live)) {
    const from = m.index;
    let bs = 0;
    while (from - 1 - bs >= 0 && live[from - 1 - bs] === '\\') bs++;
    if (bs % 2 === 1) continue;

    let p = from + m[0].length;
    while (p < n && /\s/.test(live[p])) p++;

    if (live[p] === '*') {
      p++;
      while (p < n && /\s/.test(live[p])) p++;
    }

    if (live[p] === '[') {
      let depth = 1;
      let k = p + 1;
      while (k < n && depth > 0) {
        const ch = live[k];
        if (ch === '\\') {
          k += 2;
        } else if (ch === '{') {
          const end = groupEnd(k);
          if (end < 0) {
            k = -1;
            break;
          }
          k = end;
        } else if (ch === '[') {
          depth++;
          k++;
        } else if (ch === ']') {
          depth--;
          k++;
        } else {
          k++;
        }
      }
      if (k < 0 || depth > 0) continue;
      p = k;
      while (p < n && /\s/.test(live[p])) p++;
    }

    if (live[p] !== '{') continue;
    const closeAfter = groupEnd(p);
    if (closeAfter < 0) continue;

    const title = live
      .slice(p + 1, closeAfter - 1)
      .replace(/\s+/g, ' ')
      .trim();

    while (true) {
      const nl = source.indexOf('\n', lastOffset);
      if (nl < 0 || nl >= from) break;
      line++;
      lastOffset = nl + 1;
    }

    out.push({
      level: HEADING_LEVEL[m[1]],
      title,
      line,
      from,
    });
    HEADING_CMD.lastIndex = closeAfter;
  }

  return out;
}
