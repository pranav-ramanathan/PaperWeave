import { schema } from '@paperweave/bridge';
import { DecorationSet } from '@tiptap/pm/view';
import { expect, test } from 'vitest';
import { type FeatureEnv, mountFeatures } from '../feature';
import { ARTICLE, PX } from '../sheets';
import { target } from '../slices';
import { lay } from '../view';

const frame = { ...ARTICLE, cols: 2, colW: 200, colGap: 20, colH: 120, lineH: 12, listMargin: 24 };
const { doc, paragraph, list, list_item: item } = schema.nodes;

function layout(
  nodes: ReturnType<typeof doc.create>[],
  pins: Parameters<typeof lay>[3]['pins'],
  f = frame,
) {
  const ctx: Parameters<typeof lay>[3] = {
    f,
    measure: Object.assign((text: string) => text.length * 4, { ascent: () => 0, clear() {} }),
    fonts: { of: () => 'f', atom: 'f', size: () => 12, families: new Set(), baseline: () => 8 },
    version: 0,
    mathsVersion: 0,
    texts: new WeakMap(),
    rows: new WeakMap(),
    units: new WeakMap(),
    ids: new WeakMap(),
    next: 0,
    held: new Set(),
    policy: 'first-fit',
    frozen: null,
    pins,
    built: new WeakSet(),
    moved: new Set(),
    parts: mountFeatures([], {} as FeatureEnv),
    wide: new WeakSet(),
    loose: new WeakSet(),
    charW: new Map(),
    boxH: new WeakMap(),
    sizes: 0,
    settled: new WeakMap(),
    provedLines: new WeakMap(),
    carried: null,
    boxAt: new WeakMap(),
  };
  return lay(doc.create(null, nodes), null, DecorationSet.empty, ctx, 4, null);
}

function itemAttrs(
  decos: DecorationSet,
  part: ReturnType<typeof layout>['blocks'][number]['parts'][number],
) {
  const from = part.pos - 1;
  const to = from + part.node.nodeSize;
  const decoration = decos.find(from, to).find((d) => d.from === from && d.to === to);
  return (
    decoration as unknown as { type: { attrs: { class?: string; style?: string } } } | undefined
  )?.type.attrs;
}

test('a flowing list keeps each pinned item at the PDF inset and sets new items to the look', () => {
  const f = frame;
  const a = item.create(null, schema.text('Pinned first item'));
  const b = item.create({ depth: 1 }, schema.text('Pinned nested item'));
  const c = item.create(null, schema.text('New item'));
  const pin = (inset: number) => ({
    build: 'build',
    ends: [],
    lines: [
      {
        page: 1,
        x: (target(0, f).x + inset) / PX,
        y: (f.y + 8) / PX,
        width: (f.colW - inset) / PX,
      },
    ],
  });
  const laid = layout(
    [
      paragraph.create(null, schema.text('New text before the list.')),
      list.create(null, [a, b, c]),
    ],
    new WeakMap([
      [a, pin(20)],
      [b, pin(42)],
    ]),
  );
  expect(laid.placement.blocks[1].shown).toBeUndefined();
  const [first, nested, fresh] = laid.blocks[1].parts;
  expect([first.pinned, nested.pinned, fresh.pinned]).toEqual([true, true, false]);
  for (const [part, shift, width] of [
    [first, -4, 180],
    [nested, -6, 158],
  ] as const) {
    const style = itemAttrs(laid.decos, part)?.style ?? '';
    expect(style).toContain(`--pg-item-left:${shift}px`);
    expect(style).toContain(`--pg-item-width:${width}px`);
  }
  expect(fresh.width).toBe(f.colW - 24);
});

test('a pinned item flowing in the right column has space for its offset and its marker', () => {
  const f = { ...frame, colH: 24 };
  const items = ['First', 'Second', 'Third', 'Fourth'].map((text) =>
    item.create(null, schema.text(text)),
  );
  const pins = new WeakMap([
    [
      items[2],
      {
        build: 'build',
        ends: [],
        lines: [{ page: 1, x: (target(1, f).x + 20) / PX, y: (f.y + 8) / PX, width: 180 / PX }],
      },
    ],
  ]);
  const laid = layout([list.create(null, items)], pins, f);
  expect(laid.placement.blocks[0].shown).toBeUndefined();
  expect(laid.placement.blocks[0].splits).toMatchObject([{ row: 2, slice: 1 }]);
  const part = laid.blocks[0].parts[2];
  expect(part.pinned).toBe(true);
  const attrs = itemAttrs(laid.decos, part);
  expect(attrs?.class?.split(' ')).toEqual(['pg-list-right', 'pg-list-measured', 'pg-set']);
  expect(attrs?.style ?? '').toContain('--pg-item-left:-4px');
  expect(attrs?.style ?? '').toContain(`--pg-item-width:${f.colW + f.colGap + 180}px`);
});
