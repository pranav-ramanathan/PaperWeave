// usage: B=<build dir> node audit.mjs [seed]   -> labels2/audit/<kind>-NN.png (40 per kind) + index.json
// Crops the rendered page around the click (red ring + cross), source span printed underneath.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const sharp = (await import('/Users/pranavr/Developer/Projects/PaperWeave/node_modules/.pnpm/sharp@0.35.5_@types+node@26.6.6/node_modules/sharp/dist/index.mjs')).default;
const here = path.dirname(new URL(import.meta.url).pathname);
const L2 = path.resolve(here, '..');
const P = path.resolve(L2, '..');
const B = process.env.B;
const roots = { 'iclr-main': 'main', 'amortized-evidence': 'manuscript', 'copied-perturbed': 'main', 'lind-jepa': 'arxiv', adenkf: 'main', 'dawn-thermal': 'main' };
const seed0 = +(process.argv[2] || 12345);
let a = seed0; const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const all = [];
for (const f of [...fs.readdirSync(L2).filter((x) => x.endsWith('.json')).map((x) => path.join(L2, x)), ...fs.readdirSync(path.join(L2, 'heldout')).map((x) => path.join(L2, 'heldout', x))]) {
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  j.points.forEach((p, i) => all.push({ ...p, idx: i, file: path.relative(L2, f), heldOut: j.heldOut, srcDir: path.join(P, j.sourceDir.replace(/^research\/pdf-edit\//, '')) }));
}
const kinds = ['cite', 'math-inline', 'math-display', 'refused'];
const outDir = path.join(L2, 'audit');
fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true });
const index = [];
const cache = new Map();
async function page(paper, n) {
  const k = paper + n;
  if (!cache.has(k)) {
    const pdf = path.join(B, paper, roots[paper] + '.pdf');
    const tmp = path.join(B, '_audit', `${paper}-${n}`); fs.mkdirSync(path.dirname(tmp), { recursive: true });
    execFileSync('pdftoppm', ['-r', '200', '-f', String(n), '-l', String(n), '-png', '-singlefile', pdf, tmp]);
    cache.set(k, tmp + '.png');
  }
  return cache.get(k);
}
const esc = (s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '?').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
for (const kind of kinds) {
  const pool = all.filter((p) => (kind === 'refused' ? p.expected.refused : p.expected.kind === kind));
  // spread across papers: shuffle then take 40
  const pick = pool.map((p) => ({ p, r: rnd() })).sort((x, y) => x.r - y.r).slice(0, kind === 'refused' ? 20 : 40).map((x) => x.p);
  let n = 0;
  for (const p of pick) {
    n++;
    const png = await page(p.paper, p.page);
    const sc = 200 / 72;
    const meta = await sharp(png).metadata();
    const cx = p.x * sc, cy = meta.height - p.y * sc;
    const w = 760, h = 300;
    const left = Math.max(0, Math.min(meta.width - w, Math.round(cx - w / 2))), top = Math.max(0, Math.min(meta.height - h, Math.round(cy - h / 2)));
    let label;
    if (p.expected.refused) label = `REFUSE: ${p.expected.why}   clicked "${p.clicked}"`;
    else {
      const buf = fs.readFileSync(path.join(p.srcDir, p.expected.file));
      const span = buf.subarray(p.expected.from, p.expected.to).toString('utf8');
      label = `${p.expected.kind} ${p.expected.file}[${p.expected.from},${p.expected.to})  clicked "${p.clicked}"\n${span}`;
    }
    const lines = [];
    for (const ln of label.split('\n')) { for (let i = 0; i < ln.length; i += 95) lines.push(ln.slice(i, i + 95)); }
    const shown = lines.slice(0, 9); if (lines.length > 9) shown.push('... (' + (lines.length - 9) + ' more lines)');
    const th = 18 * shown.length + 10;
    const svgText = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${th}"><rect width="100%" height="100%" fill="#fff"/>${shown.map((l, i) => `<text x="6" y="${16 + 18 * i}" font-family="Menlo,monospace" font-size="13" fill="#111">${esc(l)}</text>`).join('')}</svg>`;
    const ring = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><circle cx="${cx - left}" cy="${cy - top}" r="16" fill="none" stroke="#e00" stroke-width="3"/><line x1="${cx - left - 24}" y1="${cy - top}" x2="${cx - left + 24}" y2="${cy - top}" stroke="#e00" stroke-width="1"/><line x1="${cx - left}" y1="${cy - top - 24}" x2="${cx - left}" y2="${cy - top + 24}" stroke="#e00" stroke-width="1"/></svg>`;
    const crop = await sharp(png).extract({ left, top, width: w, height: h }).composite([{ input: Buffer.from(ring) }]).png().toBuffer();
    const file = `${kind}-${String(n).padStart(2, '0')}.png`;
    await sharp({ create: { width: w, height: h + th, channels: 3, background: '#fff' } }).composite([{ input: crop, top: 0, left: 0 }, { input: Buffer.from(svgText), top: h, left: 0 }]).png().toFile(path.join(outDir, file));
    index.push({ file, paper: p.paper, label: p.file, pointIndex: p.idx, kind: p.expected.refused ? 'refused' : p.expected.kind, page: p.page, x: p.x, y: p.y, heldOut: p.heldOut });
  }
}
fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index, null, 1));
console.log('wrote', index.length, 'crops to', outDir);
