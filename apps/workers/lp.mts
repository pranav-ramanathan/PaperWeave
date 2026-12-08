import { readFileSync } from 'node:fs';
const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
const doc = await getDocument({ data: new Uint8Array(readFileSync(process.argv[2])), useSystemFonts: true, disableFontFace: true, verbosity: 0 }).promise;
for (let n = 1; n <= doc.numPages; n++) {
  const page = await doc.getPage(n);
  const tc = await page.getTextContent();
  const it = tc.items.filter((q: any) => 'str' in q) as any[];
  for (let i = 0; i + 1 < it.length; i++) {
    if (!(it[i].str.endsWith('L') && it[i + 1].str === 'A')) continue;
    const size = Math.hypot(it[i].transform[0], it[i].transform[1]);
    // left edge of the L: item start + share of width
    const Lx = it[i].transform[4] + it[i].width * (it[i].str.length - 1) / it[i].str.length;
    let j = i + 2, s = '', right = 0;
    while (j < it.length && s.replace(/\s/g, '').length < 3) { s += it[j].str; right = it[j].transform[4] + it[j].width; j++; }
    const font = tc.styles[it[i].fontName]?.fontFamily;
    console.log(n, it[i].fontName, font, JSON.stringify(it.slice(i, j).map((q: any) => [q.str.slice(-6), +q.transform[4].toFixed(2), +q.width.toFixed(2), +Math.hypot(q.transform[0], q.transform[1]).toFixed(2)])), 'em', ((right - Lx) / size).toFixed(4));
  }
}
