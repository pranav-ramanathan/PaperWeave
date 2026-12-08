// Pages: the features of the view, in the one order they are mounted in (feature.ts says what a
// feature is). The order is the order of their editor plugins (which see a key or a click
// first), of their `start` and `applied` calls, and of their teardown.
//
// To add a feature: write a module in features/ that exports a `PagesFeature`, and add it here
// on ONE line, at the end of its group. view.ts is not edited for it.
import type { PagesFeature } from './feature';
import { cites } from './features/cites';
import { clipboard } from './features/clipboard';
import { erase } from './features/erase';
import { feet } from './features/feet';
import { hard } from './features/hard';
import { habits } from './features/habits';
import { headings } from './features/headings';
import { keys } from './features/keys';
import { maths } from './features/maths';
import { pageOne } from './features/pageone';
import { reading } from './features/reading';
import { settle } from './features/settle';
import { styles } from './features/styles';
import { theorems } from './features/theorems';
import { filemarks } from './nodes/filemark';

export const FEATURES: readonly PagesFeature[] = [
  // -- The look: before anything is measured. New ones at the end of this group.
  styles,
  reading,
  filemarks,
  // -- Places from the layout: keys that move the caret. New ones at the end of this group.
  habits,
  keys,
  clipboard,
  // -- Blocks and atoms drawn in place, sized for the layout. New ones at the end of this group.
  maths,
  hard,
  cites,
  erase,
  feet,
  theorems,
  // -- Headings: what is drawn before their text. New ones at the end of this group.
  headings,
  // -- Page one: what is not printed, and the abstract. New ones at the end of this group.
  pageOne,
  // -- Against the build: what the PDF says of the page. New ones at the end of this group.
  settle,
];
