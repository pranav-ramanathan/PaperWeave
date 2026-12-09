// The order in which the feel check answers the page's requests for a new build
// (tests/e2e/pages-feel.spec.ts holds them until the build is made).
//
// The page asks for a build's parts from several places. The build pane polls the builds list, and
// when it hears of a new build the look (PagesView.ts `learn`), the settler's line map
// (settle.ts:351), the citations' line map (printedfeed.ts:157) and the labels are asked for. The
// picture feed (hardfeed.ts:102) polls the same list on its own, so its line map is asked for before
// or after the others, as its poll falls. The PDF and the bibliography are asked for once a map has
// come. Answered in the order asked, where the picture feed's poll fell would change what the page
// draws between two answers from run to run. Answered in a fixed order of what each request is for,
// the same answers come in the same order every run.

/** A request held: for which build (0 is the first newer build the page asked about), what it
 * asks for (`look`, `lines`, `labels`, `pdf`, `bbl`), and whether the picture feed asked. */
export type Held = { build: number; what: string; pictures: boolean };

/** What is answered first, within a build: as the page asks when the build pane hears first. */
const ORDER = ['look', 'lines', 'labels', 'pictures', 'pdf', 'bbl'];

const rank = (h: Held) => {
  const r = ORDER.indexOf(h.pictures ? 'pictures' : h.what);
  return r < 0 ? ORDER.length : r;
};

/** Which held request to answer next: an older build's first, then by `ORDER`, then the one
 * asked first. -1 when none is held. */
export function nextAnswer(held: readonly Held[]): number {
  let best = -1;
  for (let i = 0; i < held.length; i++) {
    const h = held[i];
    const b = held[best];
    if (!b || h.build < b.build || (h.build === b.build && rank(h) < rank(b))) best = i;
  }
  return best;
}

/** A request in words, for the details: "pictures lines", "look (build 2)". */
export const said = (h: Held) =>
  `${h.pictures ? 'pictures ' : ''}${h.what}${h.build ? ` (build ${h.build + 1})` : ''}`;
