// Pages feature: the keys that move the caret by lines and pages, across slices (P24; keys.ts).
// Up and Down across a slice's edge, Page Up and Down, Home and End as shown, Mod+Alt+Up and Down
// to the head of a page, answered from the layout. And tabbed into, the view puts its caret in
// the text (`watch`), so that these keys have one to move. A caret clicked at the start of a
// wrapped line stays drawn there (selection.ts, `keepSide`). After an undo or a redo, wherever it
// was pressed, the caret is at the change and the change in view (selection.ts, `showChange`).
import { Plugin } from '@tiptap/pm/state';
import type { PagesFeature } from '../feature';
import { pagesKeys } from '../keys';
import { keepSide, showChange } from '../selection';

export const keys: PagesFeature = {
  name: 'keys',
  mount(env) {
    const k = pagesKeys(
      { frame: env.frame, ...env.layout },
      (m) => env.source.say?.(m),
      // A block said to go only with a whole (a theorem's `\begin` and `\end` lines, P32).
      (node, pos) => node.type.name === 'raw_block' && !!env.atomSaid(node, pos).whole,
    );
    return {
      plugins: [new Plugin({ view: (v) => ({ destroy: k.watch(v) }) }), keepSide()],
      keys: { moves: k.moves, down: k.down },
      destroy: showChange(env.view, env.bridge, env.source.undo),
    };
  },
};
