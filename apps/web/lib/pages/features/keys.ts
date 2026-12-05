// Pages feature: the keys that move the caret by lines and pages, across slices (P24; keys.ts).
// Up and Down across a slice's edge, Page Up and Down, Home and End as shown, Mod+Alt+Up and Down
// to the head of a page, answered from the layout. And tabbed into, the view puts its caret in
// the text (`watch`), so that these keys have one to move.
import { Plugin } from '@tiptap/pm/state';
import type { PagesFeature } from '../feature';
import { pagesKeys } from '../keys';

export const keys: PagesFeature = {
  name: 'keys',
  mount(env) {
    const k = pagesKeys({ frame: env.frame, ...env.layout }, (m) => env.source.say?.(m));
    return {
      plugins: [new Plugin({ view: (v) => ({ destroy: k.watch(v) }) })],
      keys: { moves: k.moves, down: k.down },
    };
  },
};
