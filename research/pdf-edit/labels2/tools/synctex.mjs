// Minimal SyncTeX (v1, pdfTeX) reader. Coordinates are returned in PDF points, origin TOP-left (y = baseline).
import fs from 'node:fs';
import zlib from 'node:zlib';
const K = 72 / 72.27 / 65536;
export function loadSynctex(file) {
  const raw = fs.readFileSync(file);
  const txt = (file.endsWith('.gz') ? zlib.gunzipSync(raw) : raw).toString('utf8');
  const inputs = {};
  const pages = [];
  let page = null;
  const stack = [];
  for (const line of txt.split('\n')) {
    const c = line[0];
    if (line.startsWith('Input:')) { const m = line.match(/^Input:(\d+):(.*)$/); inputs[m[1]] = m[2]; continue; }
    if (c === '{') { page = { n: +line.slice(1), nodes: [] }; pages.push(page); continue; }
    if (c === '}') { page = null; continue; }
    if (!page) continue;
    if (c === ')' || c === ']') { stack.pop(); continue; }
    const m = line.match(/^([(\[vhkg$x])(\d+),(\d+):(-?\d+),(-?\d+)(?::(-?\d+)(?:,(-?\d+),(-?\d+))?)?$/);
    if (!m) continue;
    const [, t, tag, ln, x, y, w, h, d] = m;
    const node = { t, tag: +tag, line: +ln, x: +x * K, y: +y * K, w: w === undefined ? 0 : +w * K, h: h === undefined ? 0 : +h * K, d: d === undefined ? 0 : +d * K, depth: stack.length };
    page.nodes.push(node);
    if (t === '(' || t === '[') stack.push(node);
  }
  return { inputs, pages };
}
