import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// The type scale's sizes (next.css, .claude/design/DESIGN.md) are font sizes, not colours: told
// to tailwind-merge, so that `text-caption text-background` keeps both and `text-sm text-title`
// keeps the last.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ['caption', 'small', 'body', 'lead', 'heading', 'title', 'headline', 'display'],
    },
  },
});

/** Class names for the new look's components: later ones win over earlier ones (shadcn's `cn`). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
