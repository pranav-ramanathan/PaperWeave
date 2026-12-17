// The new look's three faces, self-hosted (SIL Open Font License 1.1, the licences are beside the
// files): Literata for the paper, headings and the mark's word; Atkinson Hyperlegible Next for
// tools and labels; Atkinson Hyperlegible Mono for source and file names. Variable fonts, Latin
// only, served from /_next/static/media (font-src 'self').
//
// Each one only declares a custom property (layout.tsx puts the classes on <html>); next.css reads
// them inside the [data-ui='next'] scope.
// Preloaded: the new look is the default (T51), so most pages use all three from the first paint.
import localFont from 'next/font/local';

export const literata = localFont({
  src: [
    { path: './literata-latin-wght-normal.woff2', style: 'normal', weight: '200 900' },
    { path: './literata-latin-wght-italic.woff2', style: 'italic', weight: '200 900' },
  ],
  variable: '--pw-font-serif',
  display: 'swap',
  preload: true,
  fallback: ['Iowan Old Style', 'Georgia', 'serif'],
});

export const atkinson = localFont({
  src: [
    {
      path: './atkinson-hyperlegible-next-latin-wght-normal.woff2',
      style: 'normal',
      weight: '200 800',
    },
  ],
  variable: '--pw-font-sans',
  display: 'swap',
  preload: true,
  fallback: ['system-ui', 'sans-serif'],
});

export const atkinsonMono = localFont({
  src: [
    {
      path: './atkinson-hyperlegible-mono-latin-wght-normal.woff2',
      style: 'normal',
      weight: '200 800',
    },
  ],
  variable: '--pw-font-mono',
  display: 'swap',
  preload: true,
  fallback: ['ui-monospace', 'Menlo', 'monospace'],
});

// Latin Modern, the face most LaTeX papers are set in (GUST Font License, beside the files): what
// is outside the paper is set in the paper's own type. Three cuts, each drawn for its size, as TeX
// uses them: the 17 pt for titles, the 12 pt for headings and reading text, and the caps-and-small-
// caps for labels. Latin subset, made from TeX Live's OpenType files with pyftsubset.
export const roman = localFont({
  src: [
    { path: './lmroman12-regular.woff2', style: 'normal', weight: '400' },
    { path: './lmroman12-italic.woff2', style: 'italic', weight: '400' },
    { path: './lmroman12-bold.woff2', style: 'normal', weight: '700' },
  ],
  variable: '--pw-font-roman',
  display: 'swap',
  preload: true,
  fallback: ['Iowan Old Style', 'Georgia', 'serif'],
});

export const titling = localFont({
  src: [{ path: './lmroman17-regular.woff2', style: 'normal', weight: '400' }],
  variable: '--pw-font-titling',
  display: 'swap',
  preload: true,
  fallback: ['Iowan Old Style', 'Georgia', 'serif'],
});

export const smallCaps = localFont({
  src: [{ path: './lmromancaps10-regular.woff2', style: 'normal', weight: '400' }],
  variable: '--pw-font-caps',
  display: 'swap',
  preload: false,
  fallback: ['Iowan Old Style', 'Georgia', 'serif'],
});

/** The classes, for <html>. */
export const fontClasses = `${literata.variable} ${atkinson.variable} ${atkinsonMono.variable} ${roman.variable} ${titling.variable} ${smallCaps.variable}`;
