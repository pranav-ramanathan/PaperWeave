// Pages: the checked-in look of a paper's class, used before its first build has a look of its
// own (DESIGN 4.4: "the four named classes ... have a checked-in look each"). The files are
// packages/layout/src/looks/{article,article-11pt,article-12pt,ieeetran,acmart,amsart}.json (P59). The import
// is a context over that folder, so that this file builds, and finds nothing, while the files are
// not there yet: every miss is a null and the caller keeps its default page.
import type { ServedLook } from './styles';

/** The files of checked-in looks: one per sample paper of scripts/pages/make-looks.ts. */
export type ClassFile =
  'article' | 'article-11pt' | 'article-12pt' | 'ieeetran' | 'acmart' | 'amsart';

/**
 * The options of each look's sample paper (scripts/pages/make-looks.ts), without the class's
 * default size. A look is the page of its sample's `\documentclass` line, options and all: the
 * size, the paper, the columns and a class's format each change it.
 */
const SAMPLE_OPTIONS: Record<ClassFile, readonly string[]> = {
  article: [],
  'article-11pt': ['11pt'],
  'article-12pt': ['12pt'],
  ieeetran: ['conference'],
  acmart: ['sigconf'],
  amsart: [],
};

/** The looks a class may be drawn in, by class name. */
const FILES = new Map<string, readonly ClassFile[]>([
  ['article', ['article', 'article-11pt', 'article-12pt']],
  ['report', ['article', 'article-11pt', 'article-12pt']],
  ['book', ['article', 'article-11pt', 'article-12pt']],
  ['IEEEtran', ['ieeetran']],
  ['acmart', ['acmart']],
  ['amsart', ['amsart']],
  ['amsproc', ['amsart']],
  ['amsbook', ['amsart']],
]);

/**
 * The file a `\documentclass` is drawn from, or null for a class that has none, or for options
 * that no sample of the class has (a two-column `article`, an IEEEtran journal): such a paper is
 * drawn on the default page until its own look comes, not in another paper's page.
 */
export function classFile(source: string): ClassFile | null {
  const m = /^[^%\n]*\\documentclass\s*(?:\[([^\]]*)\])?\s*\{\s*([A-Za-z0-9_-]+)\s*\}/m.exec(
    source,
  );
  const files = m ? FILES.get(m[2]) : undefined;
  if (!m || !files) return null;
  const options = new Set(
    (m[1] ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  );
  // 10pt is the default size of every class here but acmart, whose formats set the size.
  if (files[0] !== 'acmart') options.delete('10pt');
  return (
    files.find(
      (f) =>
        SAMPLE_OPTIONS[f].length === options.size && SAMPLE_OPTIONS[f].every((o) => options.has(o)),
    ) ?? null
  );
}

/** The checked-in look of a class, or null when there is none (or the files are not merged yet). */
export async function classLook(file: ClassFile | null): Promise<ServedLook | null> {
  if (!file) return null;
  try {
    const mod = (await import(`../../../../packages/layout/src/looks/${file}.json`)) as {
      default: ServedLook;
    };
    return mod.default?.usable ? mod.default : null;
  } catch {
    return null;
  }
}

/**
 * The class of the text, told to `set` now and again as the text changes, until there is a text
 * to read. The Pages view is made before the file's text has arrived (the file is shut until it
 * has), so reading the class once, at the first draw, finds nothing; `empty` is what an empty
 * text tells meanwhile. Returns the way to stop.
 */
export function watchClass(
  text: {
    length: number;
    toString(): string;
    observe(f: () => void): void;
    unobserve(f: () => void): void;
  },
  set: (file: ClassFile | null | undefined) => void,
  empty: ClassFile | null | undefined,
): () => void {
  let watching = false;
  const stop = () => {
    if (watching) text.unobserve(watch);
    watching = false;
  };
  const read = () => {
    set(text.length > 0 ? classFile(text.toString()) : empty);
    return text.length > 0;
  };
  function watch() {
    if (read()) stop();
  }
  if (!read()) {
    text.observe(watch);
    watching = true;
  }
  return stop;
}
