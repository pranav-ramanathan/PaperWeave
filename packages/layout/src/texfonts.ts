// TeX's numbers for the italic text faces Pages draws that the browser's fonts do not carry: each
// character's italic correction (`\/`, which `\emph` and `\textit` add after themselves; see
// items.ts) and the interword glue (`\fontdimen2` to `4` and `7`). Fractions of the font's size,
// from the fonts' own `.tfm` (tftopl), as the metric fixtures are. The page measures widths with
// the canvas in the served faces, which carry TeX's advances, kerns and ligatures; these two it
// cannot measure. Pure data, no DOM.

/** The interword glue of a face, as fractions of its size. */
export type FaceGlue = { space: number; stretch: number; shrink: number; extra: number };

/** A face's glue, and the italic correction of every character that has one, grouped by value
 * (each key is the characters with that correction). */
type Face = { glue: FaceGlue; italic: Record<string, number> };

const FACES = {
  // Computer Modern text italic, 10 pt (Latin Modern Italic on the page).
  cmti10: {
    glue: { space: 0.357776, stretch: 0.153333, shrink: 0.1022215, extra: 0.1022215 },
    italic: {
      '-': 0.028264,
      ')+': 0.036944,
      R: 0.038681,
      c: 0.056528,
      ':;': 0.058195,
      bop: 0.063124,
      '#=': 0.066164,
      '”': 0.0696125,
      e: 0.075139,
      ahmnu: 0.076714,
      s: 0.082083,
      G: 0.087222,
      gqy: 0.088472,
      '–—': 0.092079,
      DOQ: 0.0940275,
      t: 0.094861,
      '@': 0.095972,
      '&': 0.096945,
      i: 0.101896,
      BP: 0.10257,
      ﬁﬂﬃﬄdl: 0.103334,
      ']': 0.105278,
      krvw: 0.107638,
      S: 0.119722,
      E: 0.120277,
      x: 0.120417,
      '?': 0.1225,
      z: 0.122917,
      "!'’‘": 0.124168,
      FT: 0.133055,
      '0123456789': 0.135556,
      '%': 0.136389,
      J: 0.140279,
      j: 0.144673,
      CKZ: 0.145277,
      '*': 0.149167,
      IX: 0.158055,
      '(/': 0.161944,
      HMNU: 0.16389,
      '“': 0.1685,
      VW: 0.183611,
      '[': 0.1875,
      Y: 0.193832,
      ﬀf: 0.211945,
    },
  },
  // Computer Modern bold extended text italic, 10 pt.
  cmbxti10: {
    glue: { space: 0.414441, stretch: 0.176664, shrink: 0.117777, extra: 0.117777 },
    italic: {
      R: 0.025592,
      '-': 0.026111,
      ')+': 0.033055,
      c: 0.052223,
      ':;': 0.066946,
      '#=': 0.068334,
      G: 0.073473,
      bop: 0.078611,
      '”': 0.0793915,
      s: 0.081667,
      e: 0.085002,
      '&': 0.0852785,
      DOQ: 0.090625,
      '@': 0.092082,
      ahmnu: 0.094261,
      t: 0.09639,
      '–—': 0.098114,
      BP: 0.099202,
      ']': 0.099724,
      gqy: 0.105001,
      ﬁﬂﬃﬄdl: 0.108614,
      krvw: 0.111112,
      S: 0.11264,
      i: 0.113872,
      '!': 0.114168,
      E: 0.114306,
      '?': 0.114723,
      x: 0.1258335,
      '%': 0.128612,
      FT: 0.12903,
      "'’‘": 0.129446,
      '0123456789': 0.131666,
      z: 0.13889,
      CKZ: 0.142084,
      '*': 0.143333,
      J: 0.145001,
      IX: 0.156807,
      '(/': 0.158055,
      j: 0.167204,
      '“': 0.167722,
      HMNU: 0.172084,
      VW: 0.186251,
      '[': 0.1875,
      Y: 0.198029,
      ﬀf: 0.217778,
    },
  },
  // Times italic (TeX Gyre Termes Italic on the page).
  ptmri7t: {
    glue: { space: 0.25, stretch: 0.15, shrink: 0.0599985, extra: 0.0599985 },
    italic: {
      l: 0.000989,
      '[': 0.00199,
      Lx: 0.00299,
      '–—': 0.004993,
      S: 0.007996,
      $k: 0.016992,
      ﬂﬄt: 0.017993,
      '6': 0.020996,
      C: 0.021997,
      Er: 0.022998,
      d: 0.02699,
      F: 0.033997,
      '7': 0.037,
      '#M': 0.03999,
      U: 0.042993,
      X: 0.043994,
      H: 0.044995,
      J: 0.046997,
      Z: 0.05,
      I: 0.050989,
      K: 0.054993,
      N: 0.0599985,
      W: 0.072998,
      TVY: 0.07699,
      '/': 0.107996,
      ﬀf: 0.145996,
    },
  },
  // Times bold italic.
  ptmbi7t: {
    glue: { space: 0.25, stretch: 0.15, shrink: 0.0599985, extra: 0.0599985 },
    italic: {
      j: 0.000989,
      P: 0.00199,
      '4t': 0.00299,
      '6': 0.008997,
      '$C]': 0.009998,
      '(': 0.010999,
      l: 0.012,
      '”“': 0.012988,
      Id: 0.016992,
      H: 0.020996,
      U: 0.021997,
      J: 0.023999,
      '7': 0.025,
      N: 0.025989,
      X: 0.02699,
      M: 0.02799,
      '[': 0.028992,
      '#': 0.032996,
      K: 0.034998,
      T: 0.03899,
      VY: 0.047998,
      W: 0.050989,
      '/': 0.06399,
      ﬀf: 0.112988,
    },
  },
} satisfies Record<string, Face>;

/** A TeX italic face this file has the numbers of. */
export type TexItalicFace = keyof typeof FACES;

const tables = new Map<TexItalicFace, Map<string, number>>();
function table(face: TexItalicFace) {
  let t = tables.get(face);
  if (!t) {
    t = new Map();
    for (const [chars, v] of Object.entries(FACES[face].italic))
      for (const ch of chars) t.set(ch, v);
    tables.set(face, t);
  }
  return t;
}

/** The ligatures a word can end in, longest first, as the fonts have them. */
const LIGATURES: [string, string][] = [
  ['ffi', 'ﬃ'],
  ['ffl', 'ﬄ'],
  ['ff', 'ﬀ'],
  ['fi', 'ﬁ'],
  ['fl', 'ﬂ'],
];

/**
 * TeX's italic correction after `text` in `face`, as a fraction of the size: that of its last
 * character as TeX sets it (a ligature's, where the text ends in one). 0 for a character the
 * face gives none.
 */
export function italicCorrection(text: string, face: TexItalicFace): number {
  if (!text) return 0;
  const t = table(face);
  for (const [letters, lig] of LIGATURES) if (text.endsWith(letters)) return t.get(lig) ?? 0;
  return t.get([...text].at(-1)!) ?? 0;
}

/** The interword glue of `face`, as fractions of its size. */
export const faceGlue = (face: TexItalicFace): FaceGlue => FACES[face].glue;
