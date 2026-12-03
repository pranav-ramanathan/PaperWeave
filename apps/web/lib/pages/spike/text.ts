// The spike's paper: generated, so that it is the same every time and nobody's manuscript.

const WORDS = (
  'a an the of in on to for and or but with by from as at is are was were be been this that these ' +
  'those we our it its which while when where then thus hence also only both each such more most ' +
  'less than not no can may must should model method result results figure table section value ' +
  'values error errors signal signals system systems network networks channel channels estimate ' +
  'estimation approximation distribution distributions probability parameter parameters function ' +
  'functions algorithm algorithms complexity convergence performance measurement measurements ' +
  'experiment experiments evaluation implementation architecture representation transformation ' +
  'optimisation regularisation generalisation characterisation interference synchronisation ' +
  'proposed observed shown given derived obtained compared computed measured reduces improves ' +
  'requires assumes follows holds remains increases decreases linear nonlinear optimal robust ' +
  'sparse dense local global finite small large high low first second final simple general ' +
  'bound bounds rate rates gain loss noise power phase time space data set sets case cases'
).split(' ');

/** A small seeded generator (mulberry32): the same numbers on every machine. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (rnd: () => number) => WORDS[Math.floor(rnd() * WORDS.length)];

/** One paragraph of 40 to 140 words, in sentences. */
export function paragraph(rnd: () => number) {
  const words = 40 + Math.floor(rnd() * 100);
  const out: string[] = [];
  let left = 0;
  for (let i = 0; i < words; i++) {
    let w = pick(rnd);
    if (left === 0) {
      w = w[0].toUpperCase() + w.slice(1);
      left = 6 + Math.floor(rnd() * 16);
    }
    left--;
    if (left === 0 || i === words - 1) w += '.';
    else if (rnd() < 0.06) w += ',';
    out.push(w);
  }
  return out.join(' ');
}

/** A heading: a number and two to four words. */
export function heading(rnd: () => number, n: number) {
  const words = 2 + Math.floor(rnd() * 3);
  const out: string[] = [];
  for (let i = 0; i < words; i++) {
    let w = pick(rnd);
    while (w.length < 4) w = pick(rnd);
    out.push(i === 0 ? w[0].toUpperCase() + w.slice(1) : w);
  }
  return `${n} ${out.join(' ')}`;
}
