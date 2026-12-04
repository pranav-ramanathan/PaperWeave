// Undo with co-authors (G1-F9): taking back an insertion of one's own takes the whole of what is
// left of it, never a piece of a word.
//
// Yjs's UndoManager undoes a step by deleting the characters that step inserted, by their ids.
// Characters a co-author typed afterwards *inside* that insertion have ids of their own, so they
// stay: A types " These numbers come from one seed.", B changes "one seed" to "three seeds", A
// presses undo, and the paper reads "tissue.threes" (B's "three" and "s", with nothing around them).
//
// `wholeSpans` widens the step about to be undone, just before it is undone, so that it also
// takes what a co-author wrote into it:
//
// - **Inside.** A character whose two neighbours when it was typed (`origin`, `rightOrigin`) were
//   both in the step (or both inside, for the rest of a word typed there) was written into the
//   step's own text after it. It goes with it. Text that was there before the step never has such
//   neighbours (it is older than they are), so it is never taken; nor is a sentence a co-author
//   added beside the step (one of its neighbours is older text).
// - **Grown words.** Letters a co-author typed onto either end of the step, joined to a letter of
//   it with no space between (B adds "s" to the step's last word "seed"), go with it too: left,
//   they would be a piece of a word. They stop at the first character that is not a letter or
//   digit.
//
// What is added is added to the step's own record of what it inserted, so it is undone in the
// same transaction, and redo brings it back with the rest (Yjs redoes what an undo deleted).
import * as Y from 'yjs';

type DeleteSet = ReturnType<typeof Y.createDeleteSet>;
type Ranges = Map<number, Array<[clock: number, end: number]>>;

const WORD = /[\p{L}\p{N}\p{M}]/u;

const has = (r: Ranges, id: Y.ID | null) =>
  !!id && !!r.get(id.client)?.some(([a, b]) => a <= id.clock && id.clock < b);
const add = (r: Ranges, client: number, clock: number, len: number) => {
  if (len <= 0) return;
  const list = r.get(client) ?? [];
  list.push([clock, clock + len]);
  r.set(client, list);
};

/** The parts of [clock, clock + len) of one client that the set has. */
function overlaps(ds: DeleteSet, client: number, clock: number, len: number) {
  const out: Array<[number, number]> = [];
  for (const d of ds.clients.get(client) ?? []) {
    const a = Math.max(clock, d.clock);
    const b = Math.min(clock + len, d.clock + d.len);
    if (a < b) out.push([a, b]);
  }
  return out;
}

/** Every item of a text, deleted ones too, in the order of the text. */
function itemsOf(t: Y.Text) {
  const out: Y.Item[] = [];
  for (let n = t._start; n; n = n.right) out.push(n);
  return out;
}

/** A live character run of one item: its text, and whether undoing the step takes it. */
type Run = { item: Y.Item; off: number; text: string; taken: boolean };

/**
 * What a co-author wrote into the step's insertions (`ins`), and the letters they grew from its
 * ends: ids for the step to delete as well.
 */
export function writtenInto(texts: readonly Y.Text[], ins: DeleteSet): Ranges {
  const extra: Ranges = new Map();
  const inStep = (id: Y.ID | null) => !!id && Y.isDeleted(ins, id);
  for (const t of texts) {
    const items = itemsOf(t);
    const own = (it: Y.Item) => overlaps(ins, it.id.client, it.id.clock, it.length).length > 0;
    // Inside: both neighbours in the step, or inside already. Until nothing more is found.
    const inside: Ranges = new Map();
    const taken = (id: Y.ID | null) => inStep(id) || has(inside, id);
    for (let grew = true; grew; ) {
      grew = false;
      for (const it of items) {
        if (own(it) || has(inside, it.id) || !taken(it.origin) || !taken(it.rightOrigin)) continue;
        add(inside, it.id.client, it.id.clock, it.length);
        grew = true;
      }
    }
    // The live text, in runs that the undo takes or leaves.
    const runs: Run[] = [];
    for (const it of items) {
      if (it.deleted || !(it.content instanceof Y.ContentString)) {
        if (!it.deleted) runs.push({ item: it, off: 0, text: '\u0000', taken: false });
        continue;
      }
      const str = it.content.str;
      if (has(inside, it.id)) {
        runs.push({ item: it, off: 0, text: str, taken: true });
        continue;
      }
      // An item of the step's own author may be partly older than the step.
      let at = 0;
      for (const [a, b] of overlaps(ins, it.id.client, it.id.clock, it.length)) {
        const [x, y] = [a - it.id.clock, b - it.id.clock];
        if (x > at) runs.push({ item: it, off: at, text: str.slice(at, x), taken: false });
        runs.push({ item: it, off: x, text: str.slice(x, y), taken: true });
        at = y;
      }
      if (at < str.length) runs.push({ item: it, off: at, text: str.slice(at), taken: false });
    }
    // Grown words, after and before each stretch the undo takes.
    const grown: Ranges = new Map();
    const gone = (id: Y.ID | null) => taken(id) || has(grown, id);
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i]!;
      if (!r.taken) continue;
      const next = runs[i + 1];
      if (next && !next.taken && WORD.test(r.text.at(-1)!))
        for (let j = i + 1; j < runs.length; j++) {
          const n = runs[j]!;
          // Typed onto the end of what goes: its left neighbour, when typed, went (or grew).
          if (n.taken || own(n.item) || n.off !== 0 || !gone(n.item.origin)) break;
          let k = 0;
          while (k < n.text.length && WORD.test(n.text[k]!)) k++;
          add(grown, n.item.id.client, n.item.id.clock, k);
          if (k < n.text.length) break;
        }
      const prev = runs[i - 1];
      if (prev && !prev.taken && WORD.test(r.text[0]!))
        for (let j = i - 1; j >= 0; j--) {
          const p = runs[j]!;
          // Typed onto the start of what goes: its right neighbour, when typed, went (or grew).
          if (p.taken || own(p.item) || !gone(p.item.rightOrigin)) break;
          let k = p.text.length;
          while (k > 0 && WORD.test(p.text[k - 1]!)) k--;
          add(grown, p.item.id.client, p.item.id.clock + p.off + k, p.text.length - k);
          if (k > 0) break;
        }
    }
    for (const r of [inside, grown])
      for (const [client, list] of r) for (const [a, b] of list) add(extra, client, a, b - a);
  }
  return extra;
}

/** Whether undoing this step would change anything: something it inserted is still there. */
function live(texts: readonly Y.Text[], ins: DeleteSet) {
  return texts.some((t) =>
    itemsOf(t).some(
      (it) => !it.deleted && overlaps(ins, it.id.client, it.id.clock, it.length).length > 0,
    ),
  );
}

/**
 * The step `um` undoes next, widened to take what a co-author wrote into it (see the top of the
 * file). Called just before each undo.
 */
export function widen(um: Y.UndoManager) {
  const texts = um.scope.filter((t): t is Y.Text => t instanceof Y.Text);
  if (!texts.length) return;
  for (let i = um.undoStack.length - 1; i >= 0; i--) {
    const step = um.undoStack[i]!;
    // Yjs passes over a step that changes nothing; the one it will undo is the first that does.
    if (!live(texts, step.insertions)) {
      if (step.deletions.clients.size) return;
      continue;
    }
    const extra = writtenInto(texts, step.insertions);
    if (!extra.size) return;
    const more = Y.createDeleteSet();
    for (const [client, list] of extra)
      more.clients.set(
        client,
        list.map(([clock, end]) => ({ clock, len: end - clock })) as never,
      );
    step.insertions = Y.mergeDeleteSets([step.insertions, more]);
    return;
  }
}

/** `um`, whose every undo first takes in what co-authors wrote into the step (`widen`). */
export function wholeSpans(um: Y.UndoManager): Y.UndoManager {
  const undo = um.undo.bind(um);
  um.undo = () => {
    widen(um);
    return undo();
  };
  return um;
}
