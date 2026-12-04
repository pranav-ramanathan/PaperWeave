// Pages: the features of the view, in the one order they are mounted in (feature.ts says what a
// feature is). The order is the order of their editor plugins (which see a key or a click
// first), of their `start` and `applied` calls, and of their teardown.
//
// To add a feature: write a module in features/ that exports a `PagesFeature`, and add it here
// on ONE line, at the end of its group. view.ts is not edited for it.
import type { PagesFeature } from './feature';
import { maths } from './features/maths';
import { settle } from './features/settle';
import { styles } from './features/styles';

export const FEATURES: readonly PagesFeature[] = [
  // -- The look: before anything is measured. New ones at the end of this group.
  styles,
  // -- Blocks and atoms drawn in place, sized for the layout. New ones at the end of this group.
  maths,
  // -- Against the build: what the PDF says of the page. New ones at the end of this group.
  settle,
];
