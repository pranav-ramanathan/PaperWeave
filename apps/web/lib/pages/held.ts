// Pages: edits made on the page that are not in the paper (G1-F9). A formula's, citation's or
// reference's new LaTeX is written only when its field is left (nodes/math.ts, nodes/command.ts),
// and the writing can be refused: a co-author changed the same text first (a conflict), or the
// new text would not stand where it is. The person's version is then kept, and held here until
// they choose what becomes of it:
//
// - **Use mine**: their version goes in over what is there now;
// - **Use theirs**: their version is dropped, and the paper is as it is;
// - **Open in Source**: the place is shown in the source, where they can see both.
//
// While an edit is held the editor's status line says so ("1 edit not saved: conflict") and never
// "All edits saved". A held edit is shown on the page by its open field while there is one; when
// the field goes (Pages is closed, or the formula itself is redrawn or deleted), it is kept here,
// in memory, with the place it was for, and the status line still says it is not saved.
import type { Command, CommandResult } from '@paperweave/bridge';
import * as Y from 'yjs';

/** An edit on the page that is not in the paper. */
export type HeldEdit = {
  /** What it is an edit of, in words: "formula", "citation", "reference", "command". */
  what: string;
  /** The person's version. */
  draft: string;
  /** Refused because a co-author changed the same text first. */
  conflict: boolean;
  /** The text it is to replace, from and to; null where that could not be told. */
  from: Y.RelativePosition | null;
  to: Y.RelativePosition | null;
};

/** The open field that shows a held edit on the page, while there is one. */
export type HeldField = {
  /** Put the person's version in place of what is there now. */
  mine(): void;
  /** Drop the person's version: the field closes, and draws what is in the paper. */
  theirs(): void;
};

export type Held = HeldEdit & { key: object };

export type HeldEdits = {
  /** Hold an edit (again: its newest version), shown by `field`, or by nothing on the page. */
  hold(key: object, edit: HeldEdit, field: HeldField | null): void;
  /** The edit is in the paper, or dropped. */
  release(key: object): void;
  /** Whether an edit is held under `key`. */
  holds(key: object): boolean;
  list(): readonly Held[];
  mine(key: object): Promise<void>;
  theirs(key: object): void;
  source(key: object): void;
};

export function heldEdits(o: {
  ytext: Y.Text;
  /** Carry out an edit on the server. */
  run(c: Command): Promise<CommandResult>;
  /** Show a stretch of the text in the source view. */
  showSource(from: number, to: number): void;
  say(message: string): void;
  /** The edits held, after every change. */
  changed(list: readonly Held[]): void;
}): HeldEdits {
  const held = new Map<object, { edit: HeldEdit; field: HeldField | null }>();
  const list = () => [...held].map(([key, h]) => ({ key, ...h.edit }));
  const tell = () => o.changed(list());
  /** Where the held edit's text is now, in the text as it is. */
  const place = (e: HeldEdit) => {
    const doc = o.ytext.doc!;
    const a = e.from && Y.createAbsolutePositionFromRelativePosition(e.from, doc)?.index;
    const b = e.to && Y.createAbsolutePositionFromRelativePosition(e.to, doc)?.index;
    // Nothing between them: the text it replaced is gone (a formula is never empty).
    return a == null || b == null || b <= a ? null : { a, b };
  };
  return {
    hold(key, edit, field) {
      held.set(key, { edit, field });
      tell();
    },
    release(key) {
      if (held.delete(key)) tell();
    },
    holds: (key) => held.has(key),
    list,
    async mine(key) {
      const h = held.get(key);
      if (!h) return;
      // On the page: the field puts it in, as leaving it does, with the field's own checks.
      if (h.field) return h.field.mine();
      const at = place(h.edit);
      if (!at || !h.edit.from || !h.edit.to) {
        o.say(`That ${h.edit.what} is not in the text any more. Open the source to put yours in.`);
        return;
      }
      const result = await o
        .run({
          key: crypto.randomUUID(),
          from: h.edit.from,
          to: h.edit.to,
          expected: o.ytext.toString().slice(at.a, at.b),
          replacement: h.edit.draft,
        })
        .catch(() => null);
      if (result === null) return o.say('That edit could not be made. Check the connection.');
      if (result === 'conflict')
        return o.say(`That ${h.edit.what} changed again before yours arrived. Try again.`);
      if (held.get(key) === h) {
        held.delete(key);
        tell();
      }
    },
    theirs(key) {
      const h = held.get(key);
      if (!h) return;
      held.delete(key);
      tell();
      h.field?.theirs();
    },
    source(key) {
      const h = held.get(key);
      const at = h && place(h.edit);
      if (at) o.showSource(at.a, at.b);
      else if (h) o.say(`That ${h.edit.what} is not in the text any more.`);
    },
  };
}

/** What the status line says while edits are held. */
export function notSavedWords(list: readonly HeldEdit[]): string {
  const n = list.length;
  const edits = `${n} edit${n === 1 ? '' : 's'} not saved`;
  const first = list[0]!;
  if (list.some((e) => e.conflict))
    return n === 1
      ? `${edits}: conflict. Someone else changed this ${first.what} before your edit arrived.`
      : `${edits}: conflict. Someone else changed the same text before your edits arrived.`;
  return n === 1 ? `${edits}: your ${first.what} is not in the paper.` : `${edits}.`;
}
