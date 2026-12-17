/** A file the editor opens: one that is text (an image or a PDF is read-only). */
type Openable = { id: string; path: string; readonly: unknown };

/**
 * The file the paper opens on: its root file, else its first TeX file, else its first text file.
 * Null when it has none the editor can open.
 */
export function openingFile(files: Openable[], root: string | null | undefined): string | null {
  const text = files.filter((f) => !f.readonly);
  const tex = (f: Openable) => /\.(tex|ltx)$/i.test(f.path);
  const chosen =
    (root ? text.find((f) => f.path === root) : undefined) ?? text.find(tex) ?? text[0];
  return chosen?.id ?? null;
}
