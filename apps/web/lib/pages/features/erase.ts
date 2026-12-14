// Pages feature: Backspace and Delete next to an atom (erase.ts; G1-F25, G1-INV). The first press
// selects a formula, a footnote, a citation, a picture and says so; the second deletes it. One
// rule for every atom, named by the feature that draws it (`MountedFeature.atom`).
import { erasePlugin } from '../erase';
import type { PagesFeature } from '../feature';

export const erase: PagesFeature = {
  name: 'erase',
  mount(env) {
    return {
      plugins: [
        erasePlugin({
          editable: env.editable,
          say: (message) => env.source.say?.(message),
          atom: env.atomSaid,
          ownStep: () => env.source.undo.stopCapturing(),
        }),
      ],
    };
  },
};
