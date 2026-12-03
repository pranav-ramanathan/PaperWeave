// usage: node extract.mjs <paper.pdf> <out.json>
// Page sizes, pdf.js text items, hyperref link annotations (dest names) and pdftotext -bbox word boxes.
// No source mapping happens here.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const root = '/Users/pranavr/Developer/Projects/PaperWeave/node_modules/.pnpm/pdfjs-dist@6.5.438/node_modules/pdfjs-dist/';
const pdfjs = await import(root + 'legacy/build/pdf.mjs');
const [pdf, out] = process.argv.slice(2);
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(pdf)), useSystemFonts: true, standardFontDataUrl: root + 'standard_fonts/' }).promise;
const pages = [];
for (let n = 1; n <= doc.numPages; n++) {
  const p = await doc.getPage(n);
  const [x0, y0, x1, y1] = p.view;
  const tc = await p.getTextContent();
  const items = tc.items.filter((i) => i.str !== '').map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: i.height }));
  const an = (await p.getAnnotations()).filter((a) => a.subtype === 'Link').map((a) => ({ rect: a.rect, dest: typeof a.dest === 'string' ? a.dest : null, url: a.url || null }));
  pages.push({ page: n, W: x1 - x0, H: y1 - y0, items, links: an });
}
// word boxes (top-left origin) from poppler
const html = execFileSync('pdftotext', ['-bbox', pdf, '-'], { maxBuffer: 1 << 30 }).toString('utf8');
let cur = -1;
for (let line of html.split('\n')) {
  line = line.trim();
  if (line.startsWith('<page ')) { cur++; pages[cur].words = []; continue; }
  const m = line.match(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*)<\/word>/);
  if (m) pages[cur].words.push({ x0: +m[1], x1: +m[3], t: +m[2], b: +m[4], s: m[5].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&') });
}
fs.writeFileSync(out, JSON.stringify(pages));
const nl = pages.reduce((a, p) => a + p.links.length, 0), cl = pages.reduce((a, p) => a + p.links.filter((l) => /^cite\./.test(l.dest || '')).length, 0);
console.log(pdf, 'pages', pages.length, 'links', nl, 'cite links', cl);
