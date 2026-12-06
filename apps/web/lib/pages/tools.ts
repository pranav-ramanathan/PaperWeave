// Pages and the editor's toolbar (G1-F6): where its tools act, and their shortcuts on the page.
//
// The toolbar's tools act where the person's caret is in the text, as it was when the keyboard
// left the text for the toolbar (a click on a button, Shift+Tab to it). It is kept from that
// moment as places in the shared text that move with it, so that what others type meanwhile moves
// it along; and if the characters it stood by are deleted meanwhile, the place is gone, and the
// tool is refused rather than put somewhere near.
//
// A formula open in place has the keyboard in its own field: a tool pressed then acts just after
// that formula, where it is in the text now (G1-F25). Never at a place kept before: the place is
// kept again whenever the keyboard leaves the page, from the text or from a field in it.
import * as Y from 'yjs';
import { ALT_KEYS, type AskWhat, VISUAL_SHORTCUTS } from '../visual';

/** A selection as two places in the file's text (offsets), as Pages and Source give them. */
export type Place = { anchor: number; head: number };

/** A place kept: each end tied to the character beside it in the shared text. */
export type Held = { anchor: Y.RelativePosition; head: Y.RelativePosition };

/**
 * Keep a place. A caret is tied to the character before it: the one it was typed after, which
 * stays before it whatever is typed after it. A selection's ends are tied to its own first and
 * last characters.
 */
export function hold(ytext: Y.Text, { anchor, head }: Place): Held {
  if (anchor === head) {
    const at = Y.createRelativePositionFromTypeIndex(ytext, head, -1);
    return { anchor: at, head: at };
  }
  const forward = anchor < head;
  const from = (i: number) => Y.createRelativePositionFromTypeIndex(ytext, i, 0);
  const to = (i: number) => Y.createRelativePositionFromTypeIndex(ytext, i, -1);
  return forward
    ? { anchor: from(anchor), head: to(head) }
    : { anchor: to(anchor), head: from(head) };
}

/**
 * Where a kept place is in the text now, or 'gone' if a character an end was tied to has been
 * deleted since (or the text itself has gone).
 */
export function whereHeld(ytext: Y.Text, held: Held): Place | 'gone' {
  const doc = ytext.doc;
  if (!doc) return 'gone';
  const at = (r: Y.RelativePosition) => {
    if (r.item) {
      try {
        const item = Y.getItem(doc.store, r.item);
        if (item.deleted) return null;
      } catch {
        return null;
      }
    }
    const abs = Y.createAbsolutePositionFromRelativePosition(r, doc);
    return abs && abs.type === ytext ? abs.index : null;
  };
  const anchor = at(held.anchor);
  const head = held.head === held.anchor ? anchor : at(held.head);
  return anchor === null || head === null ? 'gone' : { anchor, head };
}

/** A tool of the editor's toolbar that has a shortcut (Undo and Redo are the view's own). */
export type PagesTool = AskWhat | 'emph' | 'bold';

/**
 * The toolbar's shortcuts on the page: the keys its tooltips and `aria-keyshortcuts` say, bound as
 * the visual view binds them (lib/visual.ts), in prosemirror-keymap's notation.
 */
export const TOOL_KEYS: Readonly<Record<string, PagesTool>> = {
  [VISUAL_SHORTCUTS.italic]: 'emph',
  [VISUAL_SHORTCUTS.bold]: 'bold',
  [VISUAL_SHORTCUTS.equation]: 'equation',
  [VISUAL_SHORTCUTS.reference]: 'reference',
  [VISUAL_SHORTCUTS.citation]: 'citation',
  [VISUAL_SHORTCUTS.footnote]: 'footnote',
  [VISUAL_SHORTCUTS.figure]: 'figure',
  [VISUAL_SHORTCUTS.table]: 'table',
  [VISUAL_SHORTCUTS.heading]: 'heading',
  'Mod-Alt-2': 'heading',
  'Mod-Alt-3': 'heading',
  [VISUAL_SHORTCUTS.bulleted]: 'bulleted',
  [VISUAL_SHORTCUTS.numbered]: 'numbered',
};

/**
 * The older Alt+letter shortcuts (Alt+= an equation, Alt+C a citation), as the visual view takes
 * them: only where Alt leaves the key as it is. On a Mac, Option types another character.
 */
export function altTool(
  e: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
): PagesTool | null {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
  return Object.hasOwn(ALT_KEYS, e.key) ? ALT_KEYS[e.key] : null;
}
