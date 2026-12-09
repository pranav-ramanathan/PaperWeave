export * from './types.ts';
export * from './metrics.ts';
// Listed by name: paginate.ts and breaker.ts each have a `badness`. The paginator's (fractional
// pixels, for page breaks) is exported as `pageBadness`; `badness` is the breaker's (TeX's integers).
export {
  type Anchor,
  type Block,
  type Rules,
  type PageShape,
  type Shape,
  type ColumnStart,
  Foot,
  type Note,
  type NotePart,
  type NoteRules,
  type Place,
  type Pagination,
  badness as pageBadness,
  noteHeight,
  pageCost,
  paginate,
  quietEnd,
  sliceOfLine,
} from './paginate.ts';
export * from './breaker.ts';
export * from './items.ts';
export * from './texfonts.ts';
export { anchorsOf, paginateSettled } from './settled.ts';
