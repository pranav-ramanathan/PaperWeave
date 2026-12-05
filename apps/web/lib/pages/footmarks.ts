// Pages: what the build printed for each footnote (G1-F8), from the PDF's text where its text is
// (nodes/hardview.ts reads it with the footnote's picture), for its mark in the paragraph
// (nodes/footmark.ts). One answer per editor, by the bridge they share: two features, one paper.
import type { Bridge } from '@paperweave/bridge';

/** A footnote, by its LaTeX: the mark the PDF printed ("1"; null where none was read), its text. */
export type Footnotes = ReadonlyMap<string, { mark: string | null; text: string }>;

const NONE: Footnotes = new Map();
const said = new WeakMap<Bridge, Footnotes>();
const listeners = new WeakMap<Bridge, Set<() => void>>();

/** What the build printed for the footnotes of the paper this bridge is the text of. */
export const footnotes = (bridge: Bridge): Footnotes => said.get(bridge) ?? NONE;

/** The footnotes' pictures were read again: the marks are drawn again if they changed. */
export function setFootnotes(bridge: Bridge, next: Footnotes) {
  const had = footnotes(bridge);
  if (
    had.size === next.size &&
    [...next].every(([k, v]) => had.get(k)?.mark === v.mark && had.get(k)?.text === v.text)
  )
    return;
  said.set(bridge, next);
  for (const f of [...(listeners.get(bridge) ?? [])]) f();
}

/** Be told when what the build printed for the footnotes changes. Returns how to stop. */
export function onFootnotes(bridge: Bridge, f: () => void): () => void {
  let set = listeners.get(bridge);
  if (!set) listeners.set(bridge, (set = new Set()));
  set.add(f);
  return () => void set.delete(f);
}
