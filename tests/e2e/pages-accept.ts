// What tests/e2e/pages-accept.spec.ts types, worked out from a paper's source alone: for each
// `\section` of the document (following `\input` and `\include` into other files), the first run
// of plain prose words after its heading, and the byte offset in its file just after a short
// phrase of that run. The phrase is what the test looks for on the page; the offset is where the
// typed word must land in the saved file. Pure: files in, plan out.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, relative } from 'node:path';

export type File = { path: string; bytes: Buffer };

/** Every file of a paper's folder, as it would be uploaded (the corpus's notes left out). */
export function folderFiles(dir: string): File[] {
  const out: File[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (!['00README.json', 'SOURCE.md'].includes(name))
        out.push({ path: relative(dir, p).split('\\').join('/'), bytes: readFileSync(p) });
    }
  };
  walk(dir);
  return out;
}

/** A place to type: after `phrase`, which ends at byte `offset` of `file`. */
export type Spot = { file: string; offset: number; phrase: string };

/** One `\section` of the document, and where it may be typed into (the first that is shown). */
export type Section = { title: string; file: string; spots: Spot[] };

type Line = { file: string; start: number; text: string };

/** The part of a line before its comment (an unescaped `%`). */
function code(line: string) {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') i++;
    else if (line[i] === '%') return line.slice(0, i);
  }
  return line;
}

/** Lines of a file, each with its byte offset (the corpus is ASCII where it matters; see below). */
function lines(file: string, text: string, from = 0, to = text.length): Line[] {
  const out: Line[] = [];
  let at = from;
  for (const text_ of text.slice(from, to).split('\n')) {
    out.push({ file, start: at, text: text_ });
    at += text_.length + 1;
  }
  return out;
}

/**
 * The document's body as one run of lines, the files it inputs put in where they are input. Only
 * `\input`/`\include` alone on a line are followed, as the corpus writes them.
 */
function body(files: Map<string, string>, root: string): Line[] {
  const text = files.get(root)!;
  const begin = text.indexOf('\\begin{document}');
  const end = text.indexOf('\\end{document}');
  const expand = (ls: Line[], depth: number): Line[] =>
    ls.flatMap((l) => {
      const m = /^\s*\\(?:input|include)\s*\{([^}]+)\}\s*$/.exec(code(l.text));
      if (!m || depth > 8) return [l];
      const name = m[1].trim();
      const path = [name, `${name}.tex`].map((n) => posix.normalize(n)).find((n) => files.has(n));
      if (!path) return [l];
      return expand(lines(path, files.get(path)!), depth + 1);
    });
  return expand(lines(root, text, begin + '\\begin{document}'.length, end), 0);
}

const SECTION = /^\s*\\section\*?\s*(?:\[[^\]]*\])?\s*\{/;
const MATH_ENVS = /^(?:verbatim|lstlisting|minted|comment)$/;

/**
 * Where the text of a line is prose: outside every environment but the document, outside braces
 * and brackets that began on this line or before (a command's argument), outside maths. One
 * scanner for a section, fed its lines in order.
 */
function scanner() {
  let env = 0;
  let brace = 0;
  let math = false;
  let verbatim = false;
  return (line: string): boolean[] => {
    const prose: boolean[] = [];
    for (let i = 0; i < line.length; i++) {
      const rest = line.slice(i);
      if (verbatim) {
        const e = /^\\end\{([^}]+)\}/.exec(rest);
        if (e && MATH_ENVS.test(e[1])) verbatim = false;
        prose.push(false);
        continue;
      }
      const b = /^\\begin\{([^}]+)\}/.exec(rest);
      const e = /^\\end\{([^}]+)\}/.exec(rest);
      if (b) {
        if (MATH_ENVS.test(b[1])) verbatim = true;
        env++;
      } else if (e) env = Math.max(0, env - 1);
      else if (rest.startsWith('\\[') || rest.startsWith('\\(')) math = true;
      else if (rest.startsWith('\\]') || rest.startsWith('\\)')) math = false;
      else if (line[i] === '$' && line[i - 1] !== '\\') math = !math;
      else if (line[i] === '{' && line[i - 1] !== '\\') brace++;
      else if (line[i] === '}' && line[i - 1] !== '\\') brace = Math.max(0, brace - 1);
      prose.push(env === 0 && brace === 0 && !math && line[i] !== '{' && line[i] !== '}');
    }
    return prose;
  };
}

/** Runs of four or more plain words, single-spaced, that are prose from end to end. */
const RUN = /[A-Za-z]+(?:,? [A-Za-z]+){3,}/g;

/**
 * The sections of the paper whose root is `root`, each with the places to type in its first
 * prose paragraph: short phrases of plain words, each found once in the whole source, ending
 * where a word ends (a space or punctuation after it).
 */
export function plan(paper: File[], root: string): Section[] {
  const files = new Map(
    paper
      .filter((f) => /\.(tex|ltx)$/.test(f.path))
      .map((f) => [f.path, f.bytes.toString('latin1')]),
  );
  const all = [...files.values()].join('\n');
  const count = (s: string) => all.split(s).length - 1;
  const ls = body(files, root);
  const sections: Section[] = [];
  for (let i = 0; i < ls.length; i++) {
    const head = code(ls[i].text);
    const m = SECTION.exec(head);
    if (!m) continue;
    // The title, to its closing brace (it may run onto the next lines).
    let title = '';
    let depth = 1;
    let j = i;
    let k = m[0].length;
    for (; j < ls.length && depth > 0; j++, k = 0) {
      const t = code(ls[j].text);
      for (; k < t.length && depth > 0; k++) {
        if (t[k] === '{' && t[k - 1] !== '\\') depth++;
        else if (t[k] === '}' && t[k - 1] !== '\\') depth--;
        if (depth > 0) title += t[k];
      }
      if (depth > 0) title += ' ';
    }
    const section: Section = { title: title.trim(), file: ls[i].file, spots: [] };
    sections.push(section);
    const prose = scanner();
    let paragraph = false;
    for (let n = j; n < ls.length; n++) {
      const l = ls[n];
      const t = code(l.text);
      if (SECTION.test(t)) break;
      if (paragraph && !t.trim()) break;
      const ok = prose(t);
      for (const r of t.matchAll(RUN)) {
        const at = r.index!;
        if (at > 0 && /[\\A-Za-z@'`}-]/.test(t[at - 1])) continue;
        const words = r[0].split(' ');
        for (let w = 4; w <= Math.min(words.length, 8); w++) {
          // Ends on its last word: a comma after it stays after the typed word.
          const phrase = words.slice(0, w).join(' ').replace(/,$/, '');
          const end = at + phrase.length;
          if (!ok.slice(at, end).every(Boolean)) break;
          const after = l.text[end];
          if (after !== undefined && !/[ ,.;:\r]/.test(after)) continue;
          if (count(phrase) !== 1) continue;
          section.spots.push({
            file: l.file,
            offset: l.start + end,
            phrase,
          });
          paragraph = true;
          break;
        }
      }
    }
  }
  return sections;
}

/** `bytes` with `text` put in at each offset (offsets into the original). */
export function inserted(bytes: Buffer, at: number[], text: string): Buffer {
  const parts: Buffer[] = [];
  let from = 0;
  for (const o of [...at].sort((a, b) => a - b)) {
    parts.push(bytes.subarray(from, o), Buffer.from(text));
    from = o;
  }
  parts.push(bytes.subarray(from));
  return Buffer.concat(parts);
}

/** Where two texts differ, as a reader wants it: the first and last differing places, in context. */
export function difference(want: string, got: string): string {
  let i = 0;
  while (i < want.length && i < got.length && want[i] === got[i]) i++;
  let j = 0;
  while (
    j < want.length - i &&
    j < got.length - i &&
    want[want.length - 1 - j] === got[got.length - 1 - j]
  )
    j++;
  const line = want.slice(0, i).split('\n').length;
  const show = (s: string) => JSON.stringify(s);
  return [
    `line ${line}, byte ${i}:`,
    `  want …${show(want.slice(Math.max(0, i - 60), want.length - j + 60))}…`,
    `  got  …${show(got.slice(Math.max(0, i - 60), got.length - j + 60))}…`,
  ].join('\n');
}

/**
 * The paper as most real papers are written: each `\section` of the root's body, from its line
 * up to the next section's line (or to `\bibliography`, `\appendix` or `\end{document}`, which
 * stay in the root), moved to sections/<n>.tex and pulled in with `\input{sections/<n>}` on a
 * line of its own. The bytes are only moved: the root with each input put back is the original.
 */
export function split(paper: File[], root: string): File[] {
  const text = paper.find((f) => f.path === root)!.bytes.toString('latin1');
  const ls = text.split('\n');
  const begin = ls.findIndex((l) => code(l).includes('\\begin{document}'));
  const stop = /^\s*\\(?:bibliography|appendix|end\{document\}|newpage\s*\\appendix)/;
  const out: string[] = [];
  const parts: File[] = [];
  let part: string[] | null = null;
  const close = () => {
    if (!part) return;
    const name = `sections/${parts.length + 1}`;
    parts.push({ path: `${name}.tex`, bytes: Buffer.from(part.join('\n') + '\n', 'latin1') });
    out.push(`\\input{${name}}`);
    part = null;
  };
  ls.forEach((l, i) => {
    if (i > begin && SECTION.test(code(l))) {
      close();
      part = [l];
    } else if (part && stop.test(code(l))) {
      close();
      out.push(l);
    } else (part ?? out).push(l);
  });
  close();
  return [
    ...paper.map((f) =>
      f.path === root ? { path: root, bytes: Buffer.from(out.join('\n'), 'latin1') } : f,
    ),
    ...parts,
  ];
}
