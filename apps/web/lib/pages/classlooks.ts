// Pages: the checked-in look of a paper's class, used before its first build has a look of its
// own (DESIGN 4.4: "the four named classes ... have a checked-in look each"). The files are
// packages/layout/src/looks/{article,ieeetran,acmart,amsart}.json (P59). The import is a context
// over that folder, so that this file builds, and finds nothing, while the files are not there
// yet: every miss is a null and the caller keeps its default page.
import type { ServedLook } from './styles';

/** The files of checked-in looks, by class. */
export type ClassFile = 'article' | 'ieeetran' | 'acmart' | 'amsart';

/** The file a `\documentclass` is drawn from, or null for a class that has none. */
export function classFile(source: string): ClassFile | null {
  const m = /^[^%\n]*\\documentclass\s*(?:\[[^\]]*\])?\s*\{\s*([A-Za-z0-9_-]+)\s*\}/m.exec(source);
  switch (m?.[1]) {
    case 'article':
    case 'report':
    case 'book':
      return 'article';
    case 'IEEEtran':
      return 'ieeetran';
    case 'acmart':
      return 'acmart';
    case 'amsart':
    case 'amsproc':
    case 'amsbook':
      return 'amsart';
    default:
      return null;
  }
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
