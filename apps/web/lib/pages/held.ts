// Pages: edits made on the page that are not in the paper (G1-F9, G1-F19). A formula's, citation's
// or reference's new LaTeX is written only when its field is left (nodes/math.ts, nodes/command.ts),
// and the writing can be refused: a co-author changed the same text first (a conflict), or the
// new text would not stand where it is, or is not valid LaTeX. The person's version is then kept,
// and held here until they choose what becomes of it:
//
// - **Use mine**: their version goes in over what is there now (never one marked invalid);
// - **Use theirs**: their version is dropped, and the paper is as it is;
// - **Open in Source**: the place is shown in the source, where they can see both;
// - **Fix it here**: the field opens again with their version, to put right what is invalid.
//
// While an edit is held the editor's status line says so ("1 edit not saved: conflict") and never
// "All edits saved". An edit still being typed in a picture's open box is held too, as `editing`:
// it applies when the box is left, and the status says that instead (G1-F29). A held edit is shown on the page by its open field while there is one; when
// the field goes (Pages is closed, or the formula itself is redrawn or deleted), it is kept here,
// with the place it was for, and the status line still says it is not saved. The chip on the page
// reopens it (`reopen`), and Pages opens it again by itself when it is drawn again (`stranded`).
//
// What is held outlives the page's reload, in the tab's session storage, keyed by the file
// (`store`); the edits are put back, held, when the file is opened again. The place of each is
// kept as a position in the shared text, which the server's copy of the text still knows.
import type { Command, CommandResult } from '@paperweave/bridge';
import * as Y from 'yjs';

/** An edit on the page that is not in the paper. */
export type HeldEdit = {
  /** What it is an edit of, in words: "formula", "citation", "reference", "command". */
  what: string;
  /** The person's version, in full (a formula's with its delimiters). */
  draft: string;
  /** Refused because a co-author changed the same text first. */
  conflict: boolean;
  /** The text it is to replace, from and to; null where that could not be told. */
  from: Y.RelativePosition | null;
  to: Y.RelativePosition | null;
  /** Why the draft must not be written ("Your version isn't valid LaTeX: …"), if it must not. */
  invalid?: string | null;
  /** The text it was typed over: what the paper held when the edit was begun. */
  was?: string;
  /** The text's state when the edit was begun: who changed the place since is told (`replaced`). */
  since?: Uint8Array;
  /**
   * The edit is being typed in a box that is still open, by the name the box has ("Table 1"): it
   * is applied when the box is left, and has not failed (G1-F29). Not kept through a reload.
   */
  editing?: string | null;
};

/** The open field that shows a held edit on the page, while there is one. */
export type HeldField = {
  /** Put the person's version in place of what is there now; resolves once it is done or not. */
  mine(): void | Promise<unknown>;
  /** Drop the person's version: the field closes, and draws what is in the paper. */
  theirs(): void;
  /** Put the keyboard in the field, to put the draft right. */
  fix?(): void;
};

export type Held = HeldEdit & { key: object };

/** A co-author's change that "Use mine" replaced: who made it is told (awareness, FileEditor). */
export type Replaced = {
  /** The clients of the shared text that changed the place since the edit was begun; empty: any. */
  clients: number[];
  /** Where, in words: "§3", or "the paper". */
  where: string;
  what: string;
};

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
  /** Be told after every change of the list; returns how to stop. */
  onChange(f: (list: readonly Held[]) => void): () => void;
  /** The edits that no field shows (Pages was closed, or drawn again since). */
  stranded(): readonly Held[];
  /** Where a held edit's text is now, as indexes into the text, or null. */
  placeOf(key: object): { a: number; b: number } | null;
  /** The page's way to open a stranded edit again, while Pages is drawn. */
  attach(open: (h: Held) => boolean): () => void;
  /** Open an edit again on the page: its field, with the draft. */
  reopen(key: object): void;
  /** Fix it here: the field, with the keyboard in it. */
  fix(key: object): void;
};

/** What is kept of an edit through a reload. */
type Kept = {
  what: string;
  draft: string;
  conflict: boolean;
  from: unknown;
  to: unknown;
  invalid: string | null;
  was: string | null;
};

/** Where held edits are kept through a reload (the tab's session storage, in FileEditor). */
export type HeldStore = {
  load(): string | null;
  save(text: string | null): void;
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
  /** "Use mine" replaced a co-author's change. */
  replaced?(r: Replaced): void;
  store?: HeldStore;
}): HeldEdits {
  const held = new Map<object, { edit: HeldEdit; field: HeldField | null }>();
  const list = () => [...held].map(([key, h]) => ({ key, ...h.edit }));
  const watchers = new Set<(list: readonly Held[]) => void>();
  const openers = new Set<(h: Held) => boolean>();
  const keep = () => {
    if (!o.store) return;
    try {
      const all: Kept[] = [...held.values()].map(({ edit: e }) => ({
        what: e.what,
        draft: e.draft,
        conflict: e.conflict,
        from: e.from && Y.relativePositionToJSON(e.from),
        to: e.to && Y.relativePositionToJSON(e.to),
        invalid: e.invalid ?? null,
        was: e.was ?? null,
      }));
      o.store.save(all.length ? JSON.stringify(all) : null);
    } catch {
      // Storage may be full or shut: the edit is held in memory all the same.
    }
  };
  const tell = () => {
    keep();
    const now = list();
    o.changed(now);
    for (const f of [...watchers]) f(now);
  };
  /** Where the held edit's text is now, in the text as it is. */
  const place = (e: HeldEdit) => {
    const doc = o.ytext.doc!;
    const a = e.from && Y.createAbsolutePositionFromRelativePosition(e.from, doc)?.index;
    const b = e.to && Y.createAbsolutePositionFromRelativePosition(e.to, doc)?.index;
    // Nothing between them: the text it replaced is gone (a formula is never empty).
    return a == null || b == null || b <= a ? null : { a, b };
  };
  // What was kept through a reload is held again, with no field to show it.
  try {
    const text = o.store?.load();
    if (text) {
      for (const k of JSON.parse(text) as Kept[]) {
        if (typeof k?.draft !== 'string' || typeof k.what !== 'string') continue;
        held.set(
          {},
          {
            field: null,
            edit: {
              what: k.what,
              draft: k.draft,
              conflict: !!k.conflict,
              from: k.from ? Y.createRelativePositionFromJSON(k.from) : null,
              to: k.to ? Y.createRelativePositionFromJSON(k.to) : null,
              invalid: k.invalid ?? null,
              was: k.was ?? undefined,
            },
          },
        );
      }
      if (held.size) queueMicrotask(tell);
    }
  } catch {
    // Not what was written: nothing is put back.
  }

  /** The clients that changed the place since the edit was begun (those who must be told). */
  const changedBy = (e: HeldEdit, at: { a: number; b: number }) => {
    if (!e.since) return [];
    const since = Y.decodeStateVector(e.since);
    const out = new Set<number>();
    let index = 0;
    for (let item = o.ytext._start; item && index < at.b; item = item.right) {
      if (item.deleted || !item.countable) continue;
      const end = index + item.length;
      if (end > at.a && item.id.clock >= (since.get(item.id.client) ?? 0)) out.add(item.id.client);
      index = end;
    }
    return [...out].filter((c) => c !== o.ytext.doc!.clientID);
  };

  const board: HeldEdits = {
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
      // Never LaTeX the box marked invalid: the choice is not offered, and is refused here too.
      if (h.edit.invalid) return o.say(h.edit.invalid);
      const at = place(h.edit);
      // Who changed the place meanwhile, before it is replaced: they are told once it is.
      const told: Replaced | null =
        h.edit.conflict && at
          ? {
              clients: changedBy(h.edit, at),
              where: sectionOf(o.ytext.toString(), at.a),
              what: h.edit.what,
            }
          : null;
      // On the page: the field puts it in, as leaving it does, with the field's own checks.
      if (h.field) {
        await h.field.mine();
        if (told && !held.has(key)) o.replaced?.(told);
        return;
      }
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
        if (told) o.replaced?.(told);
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
    onChange(f) {
      watchers.add(f);
      return () => void watchers.delete(f);
    },
    stranded: () => list().filter((h) => !held.get(h.key)!.field),
    placeOf(key) {
      const h = held.get(key);
      return h ? place(h.edit) : null;
    },
    attach(open) {
      openers.add(open);
      return () => void openers.delete(open);
    },
    reopen(key) {
      const h = held.get(key);
      if (!h) return;
      if (h.field) return h.field.fix?.();
      const now = { key, ...h.edit };
      for (const open of [...openers]) if (open(now)) return;
      o.say(`Open the page to see that ${h.edit.what}.`);
    },
    fix(key) {
      board.reopen(key);
    },
  };
  return board;
}

/** Where a place in the text is, in words: the section it is in ("§3", "§2.1"), or the paper. */
export function sectionOf(text: string, at: number): string {
  const count = [0, 0, 0];
  const re = /\\(sub){0,2}section(?![*a-zA-Z])/g;
  const head = text.slice(0, at);
  for (let m = re.exec(head); m; m = re.exec(head)) {
    const level = (m[0].match(/sub/g) ?? []).length;
    count[level]!++;
    for (let i = level + 1; i < count.length; i++) count[i] = 0;
  }
  if (!count[0] && !count[1] && !count[2]) return 'the paper';
  const parts = [count[0]!];
  if (count[1] || count[2]) parts.push(count[1]!);
  if (count[2]) parts.push(count[2]!);
  return `§${parts.join('.')}`;
}

/**
 * What the status line says while edits are held. An edit still being typed in an open box is not
 * "not saved": it applies when the box is left, and the status says so (G1-F29).
 */
export function notSavedWords(all: readonly HeldEdit[]): string {
  const list = all.filter((e) => !e.editing);
  if (!list.length && all.length)
    return `Editing ${all[0]!.editing}; changes apply when you leave the box.`;
  const n = list.length;
  const edits = `${n} edit${n === 1 ? '' : 's'} not saved`;
  const first = list[0]!;
  if (list.some((e) => e.conflict))
    return n === 1
      ? `${edits}: conflict. Someone else changed this ${first.what} before your edit arrived.`
      : `${edits}: conflict. Someone else changed the same text before your edits arrived.`;
  if (n === 1 && first.invalid) return `${edits}: ${first.invalid}`;
  return n === 1 ? `${edits}: your ${first.what} is not in the paper.` : `${edits}.`;
}

/** What the chip on the page says: the status line's first words ('' for no chip). */
export function chipWords(all: readonly HeldEdit[]): string {
  const list = all.filter((e) => !e.editing);
  const n = list.length;
  if (!n) return '';
  const edits = `${n} edit${n === 1 ? '' : 's'} not saved`;
  return list.some((e) => e.conflict) ? `${edits}: conflict` : edits;
}
