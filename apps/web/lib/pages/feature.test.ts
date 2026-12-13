// The features of the Pages view put together (feature.ts): their parts in the list's order,
// and two features answering for one node type refused.
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import type { NodeView } from '@tiptap/pm/view';
import { expect, test } from 'vitest';
import { type FeatureEnv, mountFeatures, type PagesFeature, roleOf } from './feature';

const env = {} as FeatureEnv;
const nodeView = () => ({}) as NodeView;

test('parts come in the order of the list, and are torn down in it', () => {
  const heard: string[] = [];
  const feature = (name: string): PagesFeature => ({
    name,
    mount() {
      heard.push(`mount ${name}`);
      return {
        plugins: [new Plugin({})],
        start: () => void heard.push(`start ${name}`),
        applied: () => void heard.push(`applied ${name}`),
        layout: { begin: () => void heard.push(`begin ${name}`) },
        keys: {
          moves: () => (heard.push(`moves ${name}`), false),
          down: () => (heard.push(`down ${name}`), false),
        },
        destroy: () => void heard.push(`destroy ${name}`),
      };
    },
  });
  const a = feature('a');
  const b = feature('b');
  const parts = mountFeatures([a, b, { name: 'c', mount: () => ({}) }], env);
  expect(parts.plugins).toHaveLength(2);
  for (const hook of [
    parts.begin,
    parts.moves,
    parts.keyDown,
    parts.start,
    parts.applied,
    parts.destroy,
  ])
    for (const call of hook) (call as () => void)();
  expect(heard).toEqual([
    'mount a',
    'mount b',
    'begin a',
    'begin b',
    'moves a',
    'moves b',
    'down a',
    'down b',
    'start a',
    'start b',
    'applied a',
    'applied b',
    'destroy a',
    'destroy b',
  ]);
});

test('node views and sizes are found by node type', () => {
  const height = () => 40;
  const width = () => 12;
  const parts = mountFeatures(
    [
      { name: 'one', mount: () => ({ nodeViews: { math_inline: nodeView } }) },
      {
        name: 'two',
        mount: () => ({
          nodeViews: { raw_block: nodeView },
          layout: { blockHeight: { raw_block: height }, inlineWidth: { math_inline: width } },
        }),
      },
    ],
    env,
  );
  expect(Object.keys(parts.nodeViews)).toEqual(['math_inline', 'raw_block']);
  expect(parts.blockHeight.get('raw_block')).toBe(height);
  expect(parts.blockHeight.get('math_block')).toBeUndefined();
  expect(parts.inlineWidth.get('math_inline')).toBe(width);
});

test('two features answering for one node type are refused', () => {
  const views: PagesFeature = { name: 'x', mount: () => ({ nodeViews: { math_block: nodeView } }) };
  const again: PagesFeature = { name: 'y', mount: () => ({ nodeViews: { math_block: nodeView } }) };
  expect(() => mountFeatures([views, again], env)).toThrow(
    'Pages features x and y both give the node view of math_block',
  );
  const tall = (name: string): PagesFeature => ({
    name,
    mount: () => ({ layout: { blockHeight: { raw_block: () => 1 } } }),
  });
  expect(() => mountFeatures([tall('p'), tall('q')], env)).toThrow(
    'Pages features p and q both give the height of raw_block',
  );
  // A node view and a size of one type from two features is no clash.
  expect(() =>
    mountFeatures(
      [views, { name: 'z', mount: () => ({ layout: { blockHeight: { math_block: () => 1 } } }) }],
      env,
    ),
  ).not.toThrow();
});

test('a feature that draws only some nodes of a type is asked first, then the owner', () => {
  const owner = () => ({ dom: 'owner' }) as unknown as NodeView;
  const some = (name: string, takes: string) => ({
    name,
    mount: () => ({
      sharedNodeViews: {
        raw_block: (node: PMNode) =>
          node.attrs.label === takes ? ({ dom: name } as unknown as NodeView) : undefined,
      },
    }),
  });
  const parts = mountFeatures(
    [
      { name: 'hard', mount: () => ({ nodeViews: { raw_block: owner } }) },
      some('a', 'x'),
      some('b', 'y'),
    ],
    env,
  );
  const make = (label: string) =>
    (parts.nodeViews.raw_block as unknown as (n: unknown) => { dom: string })({ attrs: { label } });
  expect(make('x').dom).toBe('a');
  expect(make('y').dom).toBe('b');
  expect(make('z').dom).toBe('owner');
  // Sharing is no clash with the owner, nor with each other.
  expect(Object.keys(parts.nodeViews)).toEqual(['raw_block']);
});

test('a feature that sizes only some nodes of a type is asked first, then the owner', () => {
  const owned = (_node: PMNode, size = 1, available = Infinity) => Math.min(7 * size, available);
  const some = (name: string, takes: string, n: number): PagesFeature => ({
    name,
    mount: () => ({
      layout: {
        sharedInlineWidth: {
          raw_inline: (node, size = 1, available = Infinity) =>
            node.attrs.src === takes ? Math.min(n * size, available) : undefined,
        },
      },
    }),
  });
  const parts = mountFeatures(
    [
      { name: 'page', mount: () => ({ layout: { inlineWidth: { raw_inline: owned } } }) },
      some('a', '\\x', 11),
      some('b', '\\y', 13),
    ],
    env,
  );
  const width = (src: string, size?: number, available?: number) =>
    parts.inlineWidth.get('raw_inline')!({ attrs: { src } } as never, size, available);
  expect([width('\\x'), width('\\y'), width('% c')]).toEqual([11, 13, 7]);
  expect([width('\\x', 0.5, 6), width('\\y', 0.5, 6), width('% c', 0.5, 2)]).toEqual([5.5, 6, 2]);
  // Sharing a size is no clash with the owner, nor with each other.
  expect(() => mountFeatures([some('a', 'x', 1), some('b', 'y', 2)], env)).toThrow(
    'which nobody owns',
  );
});

test('the role of a block is the first feature that has one', () => {
  const node = { attrs: { label: 'x' } } as never;
  const parts = mountFeatures(
    [
      { name: 'one', mount: () => ({ layout: { role: () => undefined } }) },
      { name: 'two', mount: () => ({ layout: { role: () => ({ kind: 'unprinted' as const }) } }) },
      {
        name: 'three',
        mount: () => ({ layout: { role: () => ({ kind: 'box' as const, height: 3 }) } }),
      },
    ],
    env,
  );
  expect(roleOf(parts, node)).toEqual({ kind: 'unprinted' });
  expect(roleOf({ role: [] }, node)).toBeUndefined();
});
