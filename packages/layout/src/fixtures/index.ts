// The probe's results, copied from probe/build/ as typed fixtures. They are real: six papers
// (an IEEE two-column paper, an AMS paper, a plain article, a CVPR-style paper, an ACM paper
// and a TikZ paper) and the paragraphs TeX set in three of them.
import type { BlockRect, LookFile, ParagraphTruth } from '../types.ts';
import amsLook from './ams-multifile.look.json';
import articleLook from './article-basic.look.json';
import copiedLook from './copied-perturbed.look.json';
import copiedParas from './copied-perturbed.paras.json';
import ieeeLook from './ieee-typed.look.json';
import ieeeParas from './ieee-typed.paras.json';
import lindLook from './lind-jepa.look.json';
import lindParas from './lind-jepa.paras.json';
import tikzCrops from './real-tikz.figure.crops.json';
import tikzLook from './real-tikz.look.json';

export const looks = {
  'ams-multifile': amsLook,
  'article-basic': articleLook,
  'copied-perturbed': copiedLook,
  'ieee-typed': ieeeLook,
  'lind-jepa': lindLook,
  'real-tikz': tikzLook,
} satisfies Record<string, LookFile>;

// JSON has no tuples, so `breaks` and `lines` load as number arrays; the cast says what they are
// (types.test.ts checks their shape).
export const paragraphs: Record<'copied-perturbed' | 'ieee-typed' | 'lind-jepa', ParagraphTruth[]> =
  {
    'copied-perturbed': copiedParas as ParagraphTruth[],
    'ieee-typed': ieeeParas as ParagraphTruth[],
    'lind-jepa': lindParas as ParagraphTruth[],
  };

export const blockRects: Record<'real-tikz', BlockRect[]> = {
  'real-tikz': tikzCrops as BlockRect[],
};
