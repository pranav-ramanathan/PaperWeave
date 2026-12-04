// Pages feature: the paper's type from its look (P18; styles.ts). Its faces, sizes and headings
// are set on the root as CSS variables before the galley's faces are read, so that what is
// measured is what is drawn.
import type { PagesFeature } from '../feature';
import { applyStyles, type PageStyles } from '../styles';

declare module '../view' {
  interface PagesOptions {
    /** The paper's type from its look (styles.ts); the class's defaults when absent. */
    styles?: PageStyles;
  }
}

export const styles: PagesFeature = {
  name: 'styles',
  mount({ root, opts }) {
    if (opts.styles) applyStyles(root, opts.styles);
    return {};
  },
};
