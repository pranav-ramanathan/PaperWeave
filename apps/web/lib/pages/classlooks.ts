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
  const cls = documentClass(source);
  const files = cls ? FILES.get(cls.name) : undefined;
  if (!cls || !files) return null;
  const options = new Set(
    cls.options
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

/** The class a text's `\documentclass` line names, and its options as written; null for none. */
export function documentClass(source: string): { name: string; options: string } | null {
  const m = /^[^%\n]*\\documentclass\s*(?:\[([^\]]*)\])?\s*\{\s*([A-Za-z0-9_-]+)\s*\}/m.exec(
    source,
  );
  return m ? { name: m[2]!, options: m[1] ?? '' } : null;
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

/**
 * Whether a paper's look is the page its class's checked-in look has: the same columns and the
 * same type, to within the half point the PDF's own measuring has. Not the paper's size: what a
 * PDF's page measures depends on the packages the paper loads (graphicx sets it from the driver),
 * and the page is drawn at the size the paper's own look has. A short paper
 * has too few lines of prose to confirm what TeX said of its page (`few-lines`), but where TeX's
 * numbers are those of the class's sample, built with the same options, the class is not new:
 * nothing is left to doubt.
 */
export function sameAsClass(look: ServedLook, cls: ServedLook): boolean {
  const near = (a: number | null | undefined, b: number | null | undefined, by: number) =>
    a != null && b != null && Math.abs(a - b) <= by;
  return (
    look.columns.length === cls.columns.length &&
    look.columns.every(
      (c, i) => near(c.left, cls.columns[i].left, 1) && near(c.width, cls.columns[i].width, 1),
    ) &&
    near(look.leading.value, cls.leading.value, 0.2) &&
    near(look.body.size, cls.body.size, 0.1) &&
    near(look.textBlock.linesPerColumn, cls.textBlock.linesPerColumn, 0) &&
    look.body.font === cls.body.font
  );
}
