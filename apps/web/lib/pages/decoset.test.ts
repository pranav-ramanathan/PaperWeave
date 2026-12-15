// prosemirror-view is patched (patches/prosemirror-view@1.42.9.patch): DecorationSet.forChild
// binary-searches its children and skips its own decorations when none is inline, and
// Decoration.eq compares positions before types. The views ask forChild once per block on every
// update, so on a paper of 600 blocks the shipped scan was quadratic. These are the shipped
// functions of 1.42.9, copied, and random sets on which the patched ones must answer the same.
import { Schema, type Node } from '@tiptap/pm/model';
import { Transform } from '@tiptap/pm/transform';
import { Decoration, DecorationSet, type DecorationSource } from '@tiptap/pm/view';
import { expect, test } from 'vitest';

type Raw = { local: readonly Decoration[]; children: readonly (number | DecorationSet)[] };
type Spanned = Decoration & {
  type: { eq(o: unknown): boolean };
  copy(from: number, to: number): Decoration;
};
const InlineType = (Decoration.inline(1, 2, {}) as Spanned).type.constructor;

/** prosemirror-view 1.42.9's forChild, but giving the child set and the inline copies apart. */
function shipped(set: DecorationSet, offset: number, node: Node) {
  const { local: decos, children } = set as unknown as Raw;
  let child: DecorationSet | undefined;
  for (let i = 0; i < children.length; i += 3)
    if ((children[i] as number) >= offset) {
      if (children[i] == offset) child = children[i + 2] as DecorationSet;
      break;
    }
  const start = offset + 1;
  const end = start + node.content.size;
  const local: Decoration[] = [];
  for (const dec of decos as Spanned[])
    if (dec.from < end && dec.to > start && dec.type instanceof InlineType) {
      const from = Math.max(start, dec.from) - start;
      const to = Math.min(end, dec.to) - start;
      if (from < to) local.push(dec.copy(from, to));
    }
  return { child, local: local.sort((a, b) => a.from - b.from || a.to - b.to) };
}

/** prosemirror-view 1.42.9's Decoration.eq. */
const shippedEq = (a: Decoration, b: Decoration, offset = 0) =>
  (a as Spanned).type.eq((b as Spanned).type) && a.from + offset == b.from && a.to + offset == b.to;

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    quote: { group: 'block', content: 'block+' },
    rule: { group: 'block' },
    image: { group: 'inline', inline: true },
    text: { group: 'inline' },
  },
});

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

function paper(rnd: () => number, depth = 0): Node[] {
  return Array.from({ length: 1 + Math.floor(rnd() * (depth ? 4 : 40)) }, () => {
    const r = rnd();
    if (r < 0.08) return schema.node('rule');
    if (r < 0.2 && depth < 2) return schema.node('quote', null, paper(rnd, depth + 1));
    if (r < 0.25) return schema.node('paragraph');
    const text = schema.text('word '.repeat(1 + Math.floor(rnd() * 12)));
    return schema.node(
      'paragraph',
      null,
      rnd() < 0.2 ? [text, schema.node('image'), text] : [text],
    );
  });
}

/** Node decorations on blocks, inline ones within and across blocks, widgets: at every depth. */
function decorations(rnd: () => number, doc: Node) {
  const decos: Decoration[] = [];
  const size = doc.content.size;
  doc.descendants((node, pos) => {
    if (!node.isText && rnd() < 0.6)
      decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'b' }));
    if (node.isTextblock && node.content.size > 1 && rnd() < 0.5) {
      const from = pos + 1 + Math.floor(rnd() * node.content.size);
      decos.push(
        Decoration.inline(from, from + 1 + Math.floor(rnd() * (pos + node.nodeSize - from)), {
          class: 'l',
        }),
      );
    }
    if (node.isTextblock && rnd() < 0.3)
      decos.push(Decoration.widget(pos + 1, () => document.createElement('span')));
    if (rnd() < 0.04) {
      const to = Math.min(size, pos + 1 + Math.floor(rnd() * 60));
      if (to > pos + 1) decos.push(Decoration.inline(pos + 1, to, { class: 'x' }));
    }
    return !node.isTextblock;
  });
  return decos;
}

/** A random edit: typing, a deletion within or across blocks, or a split. */
function edit(rnd: () => number, doc: Node) {
  const tr = new Transform(doc);
  const at = (n: number) => 1 + Math.floor(rnd() * (n - 1));
  for (let k = 0; k < 3; k++) {
    const size = tr.doc.content.size;
    const pos = at(size);
    const r = rnd();
    try {
      if (r < 0.4 && tr.doc.resolve(pos).parent.inlineContent) tr.insert(pos, schema.text('new '));
      else if (r < 0.8) tr.delete(pos, Math.min(size - 1, pos + Math.floor(rnd() * 40)));
      else if (tr.doc.resolve(pos).parent.isTextblock) tr.split(pos);
    } catch {
      // A step the schema refuses: the next one.
    }
  }
  return tr;
}

const members = (r: DecorationSource) => {
  const sets: DecorationSet[] = [];
  r.forEachSet((s) => sets.push(s));
  return sets;
};
const spans = (ds: readonly Decoration[]) => ds.map((d) => [d.from, d.to, (d as Spanned).type]);

/** Every node's forChild, at every depth, against the shipped function's. */
function sameEverywhere(set: DecorationSet, node: Node): number {
  let checked = 0;
  node.forEach((child, offset) => {
    checked++;
    const want = shipped(set, offset, child);
    const got = set.forChild(offset, child);
    if (!want.local.length) expect(got).toBe(want.child ?? DecorationSet.empty);
    else {
      const sets = members(got);
      // The inline copies first, then the child's own set itself, not a copy.
      expect(sets.length).toBe(want.child ? 2 : 1);
      if (want.child) expect(sets[1]).toBe(want.child);
      expect(spans(sets[0].find())).toEqual(spans(want.local));
    }
    if (want.child) checked += sameEverywhere(want.child, child);
  });
  return checked;
}

test('forChild gives every child the shipped set, on created, mapped and added-to sets', () => {
  const rnd = seeded(7);
  let checked = 0;
  for (let trial = 0; trial < 300; trial++) {
    const doc = schema.node('doc', null, paper(rnd));
    const set = DecorationSet.create(doc, decorations(rnd, doc));
    checked += sameEverywhere(set, doc);
    const tr = edit(rnd, doc);
    const mapped = set.map(tr.mapping, tr.doc);
    checked += sameEverywhere(mapped, tr.doc);
    const added = mapped.add(tr.doc, decorations(rnd, tr.doc));
    checked += sameEverywhere(added, tr.doc);
    checked += sameEverywhere(added.remove(added.find().filter(() => rnd() < 0.5)), tr.doc);
  }
  expect(checked).toBeGreaterThan(10_000);
});

test('Decoration.eq answers as shipped, whatever differs', () => {
  const rnd = seeded(11);
  const make = () => {
    const from = Math.floor(rnd() * 4);
    const to = from + Math.floor(rnd() * 3);
    const attrs = { class: rnd() < 0.5 ? 'a' : 'b' };
    const r = rnd();
    if (r < 0.3) return Decoration.inline(from, to, attrs);
    if (r < 0.6) return Decoration.node(from, to, attrs);
    return Decoration.widget(from, () => document.createElement('span'), { key: attrs.class });
  };
  for (let i = 0; i < 5000; i++) {
    const a = make();
    const b = make();
    const offset = Math.floor(rnd() * 3) - 1;
    expect((a as Spanned & { eq(o: Decoration, n?: number): boolean }).eq(b, offset)).toBe(
      shippedEq(a, b, offset),
    );
  }
});
