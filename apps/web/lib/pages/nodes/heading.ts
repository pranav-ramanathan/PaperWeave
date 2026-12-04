// Section headings. P19 fills in the number; the rest of the node (its style, editing) comes with
// the heading task that owns it.
import { type Numbered, numberAt } from '../numbers';

export type HeadingPiece = { readonly kind: 'heading' };

/**
 * The number to draw before the heading whose command stands at `at` in `file`: the build's
 * where the text has not moved since, otherwise the count the next build will give. Null for a
 * starred heading, or one the class does not number. The number is not text: it is never selected
 * or edited, and the build corrects it at settle.
 */
export function headingNumber(numbered: Numbered, file: string, at: number): string | null {
  return numberAt(numbered, file, at);
}
