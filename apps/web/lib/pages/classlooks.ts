// Pages: the checked-in look of a paper's class, used before its first build has a look of its
// own (DESIGN 4.4: "the four named classes ... have a checked-in look each"). The files are
// packages/layout/src/looks/{article,ieeetran,acmart,amsart}.json (P59). The import is a context
// over that folder, so that this file builds, and finds nothing, while the files are not there
// yet: every miss is a null and the caller keeps its default page.
import type { ServedLook } from './styles';

/** The file a `\documentclass` is drawn from, or null for a class that has none. */
export function classFile(source: string): 'article' | 'ieeetran' | 'acmart' | 'amsart' | null {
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
export async function classLook(file: ReturnType<typeof classFile>): Promise<ServedLook | null> {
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
