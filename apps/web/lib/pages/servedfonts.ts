// Pages: the font service's faces in the page (DESIGN 4.4, D4). The worker makes the shared copies
// of TeX's fonts ("PW Latin Modern", "PW TeX Gyre Termes", ...) and `/fonts/tex/faces.css`
// declares them; here that sheet is put in the page, once, as a style sheet of the page's own
// (its nonce: the policy of proxy.ts), and the faces a look draws in are loaded before the view
// measures a line.
//
// Without this the page fell back to whatever Latin Modern the machine had installed, and on a
// machine without one to the app's serif: wider than TeX's, so more lines and more pages than the
// PDF. A face that is not served, or does not arrive in time, is drawn in its stand-in and the
// page says so (D7): it never waits for ever.
import type { PageStyles } from './styles';

export const FACES_URL = '/fonts/tex/faces.css';
/** How long the view waits for its faces before it draws in the stand-ins. */
export const FACES_WAIT_MS = 5000;

/** One face to load: the family's first name (the served one), its weight and style. */
export type WantedFace = { family: string; weight: 400 | 700; style: 'normal' | 'italic' };

let declared: Promise<boolean> | null = null;

/**
 * Put the served faces' declarations in the page, once. True when they are there; false where
 * the sheet could not be had (the switch off, offline): the faces are then the stand-ins.
 */
export function declareServedFaces(nonce: string, get: typeof fetch = fetch): Promise<boolean> {
  if (declared) return declared;
  const made = (async () => {
    try {
      const res = await get(FACES_URL);
      if (!res.ok) return false;
      const style = document.createElement('style');
      style.nonce = nonce;
      style.dataset.pagesFaces = '';
      style.textContent = await res.text();
      document.head.append(style);
      return true;
    } catch {
      return false;
    }
  })();
  declared = made;
  // Not had this time: asked again by the next view.
  void made.then((ok) => {
    if (!ok && declared === made) declared = null;
  });
  return made;
}

/** The first name of a CSS family list, unquoted. */
const firstName = (family: string) =>
  family
    .split(',')[0]!
    .trim()
    .replace(/^["']|["']$/g, '');

/**
 * The served faces a look draws in: the body's, every heading's and the typewriter's, once each. A face whose
 * first family is not a served one (a name the service does not have) is not asked for: it is
 * drawn in the app's serif, and the styles already say "approximate".
 */
export function facesOf(styles: PageStyles | undefined): WantedFace[] {
  if (!styles) return [];
  const all = [
    styles.body.face,
    ...Object.values(styles.heads).map((h) => h.face),
    ...(styles.mono ? [styles.mono] : []),
  ];
  const out = new Map<string, WantedFace>();
  for (const face of all) {
    const family = firstName(face.family);
    if (!family.startsWith('PW ')) continue;
    const want: WantedFace = { family, weight: face.weight, style: face.style };
    out.set(`${want.style} ${want.weight} ${want.family}`, want);
  }
  return [...out.values()];
}

/** The CSS `font` shorthand that asks for a face. */
export const fontOf = (f: WantedFace) =>
  `${f.style === 'italic' ? 'italic ' : ''}${f.weight} 16px "${f.family}"`;

/**
 * Load the faces, waiting at most `ms`. Gives back the ones that are not there to draw with: not
 * declared, failed to load, or not loaded in time.
 */
export async function loadFaces(
  faces: readonly WantedFace[],
  ms = FACES_WAIT_MS,
  fonts: Pick<FontFaceSet, 'load'> = document.fonts,
): Promise<WantedFace[]> {
  const loaded = new Set<WantedFace>();
  const each = faces.map(async (f) => {
    try {
      const got = await fonts.load(fontOf(f));
      if (got.some((face) => face.status === 'loaded')) loaded.add(f);
    } catch {
      // A face that failed is missing, as one that was never declared.
    }
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(each),
    new Promise<void>((resolve) => (timer = setTimeout(resolve, ms))),
  ]);
  clearTimeout(timer);
  return faces.filter((f) => !loaded.has(f));
}
