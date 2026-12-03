// Re-runs the acceptance checks for research/pdf-edit/labels2/*.json and labels2/heldout/*.json.
// usage: node research/pdf-edit/labels2/check.mjs [--examples]
// Uses only the labels and the corpus2 sources. No synctex, no repo parser, no resolver.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const KINDS = ['cite', 'math-inline', 'math-display'];
const shape = {
  cite: (t) => /^\\[A-Za-z]*[Cc]ite[A-Za-z]*\*?\s*(\[[^\]]*\]\s*){0,2}\{[^{}]+\}$/.test(t),
  'math-inline': (t) => /^\$[^$]+\$$/s.test(t) || /^\\\([\s\S]+\\\)$/.test(t),
  'math-display': (t) => /^\\begin\{(equation|align|gather|multline|eqnarray|flalign|alignat|displaymath)\*?\}[\s\S]*\\end\{\1\*?\}$/.test(t) || /^\\\[[\s\S]*\\\]$/.test(t),
};
const examples = process.argv.includes('--examples');
let fail = 0;
const bad = (m) => { console.log('FAIL ' + m); fail++; };
const tot = { tuning: {}, held: {} };
const seenPiece = new Set();
const sets = [['', 'tuning'], ['heldout', 'held']];
for (const [sub, grp] of sets) {
  const d = path.join(here, sub);
  for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.json')).sort()) {
    const j = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));
    const name = j.paper;
    if (!!j.heldOut !== (grp === 'held')) bad(`${f}: heldOut flag does not match its folder`);
    const dir = path.join(repo, 'research/pdf-edit/corpus2', grp === 'held' ? 'heldout' : '', name);
    if (!fs.existsSync(dir)) { bad('no source dir ' + dir); continue; }
    const c = {};
    j.points.forEach((p, i) => {
      if (p.paper !== name) bad(`${f}#${i} wrong paper`);
      if (!(p.page >= 1) || !(p.x > 0 && p.x < 700) || !(p.y > 0 && p.y < 850)) bad(`${f}#${i} bad coordinates`);
      if (typeof p.clicked !== 'string' || !p.clicked) bad(`${f}#${i} no clicked text`);
      if (p.expected.refused) { if (!p.expected.why) bad(`${f}#${i} refusal without why`); c.refused = (c.refused || 0) + 1; return; }
      const { file, from, to, kind } = p.expected;
      if (!KINDS.includes(kind)) { bad(`${f}#${i} unknown kind ${kind}`); return; }
      const buf = fs.readFileSync(path.join(dir, file));
      if (!(from >= 0 && to > from && to <= buf.length)) { bad(`${f}#${i} offsets out of range`); return; }
      const text = buf.subarray(from, to).toString('utf8');
      if (!shape[kind](text)) bad(`${f}#${i} span does not look like ${kind}: ${JSON.stringify(text.slice(0, 120))}`);
      if (kind === 'math-inline' && text.includes('\n\n')) bad(`${f}#${i} inline math spans a blank line`);
      c[kind] = (c[kind] || 0) + 1;
      seenPiece.add(`${name}|${file}|${from}|${to}`);
      if (examples) console.log(`${name} #${i} p${p.page} (${p.x},${p.y}) ${kind} ${file}[${from},${to}) ${JSON.stringify(text.slice(0, 100))}`);
    });
    for (const k of [...KINDS, 'refused']) tot[grp][k] = (tot[grp][k] || 0) + (c[k] || 0);
    const pc = Object.fromEntries(KINDS.map((k) => [k, new Set(j.points.filter((p) => p.expected.kind === k).map((p) => p.piece)).size]));
    console.log(`${name} (${grp}): ${j.points.length} points ${JSON.stringify(c)} pieces ${JSON.stringify(pc)}`);
    if (JSON.stringify(pc) !== JSON.stringify(j.pieceCount)) bad(`${f}: pieceCount in the file does not match its points`);
  }
}
for (const k of KINDS) {
  if (tot.tuning[k] < 300) bad(`tuning ${k}: ${tot.tuning[k]} < 300`);
  if (tot.held[k] < 90) bad(`held-out ${k}: ${tot.held[k]} < 90`);
}
const refs = tot.tuning.refused + tot.held.refused;
if (refs < 150) bad(`refusals ${refs} < 150`);
console.log('tuning', JSON.stringify(tot.tuning), 'held-out', JSON.stringify(tot.held), 'refusals total', refs);
const aud = path.join(here, 'audit');
for (const k of [...KINDS]) { const n = fs.readdirSync(aud).filter((x) => x.startsWith(k + '-') && x.endsWith('.png')).length; if (n < 40) bad(`audit: ${n} crops for ${k}`); }
// independence: the tools dir must not mention the three files under test
for (const f of fs.readdirSync(path.join(here, 'tools'))) {
  const t = fs.readFileSync(path.join(here, 'tools', f), 'utf8');
  if (/from\s+['"][^'"]*(markers|markmap|resolve)(\.ts|\.js)?['"]|import\([^)]*(markers|markmap|resolve)\b|require\([^)]*(markers|markmap|resolve)\b/.test(t)) bad(`tools/${f} imports a forbidden module`);
}
console.log(fail ? `${fail} FAILURES` : 'ALL CHECKS PASSED');
process.exit(fail ? 1 : 0);
