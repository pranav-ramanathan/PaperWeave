// The features of the Pages view put together (feature.ts): their parts in the list's order,
// and two features answering for one node type refused.
import { Plugin } from '@tiptap/pm/state';
import type { NodeView } from '@tiptap/pm/view';
import { expect, test } from 'vitest';
import { type FeatureEnv, mountFeatures, type PagesFeature } from './feature';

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
