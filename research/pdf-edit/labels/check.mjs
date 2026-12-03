// Re-runs the acceptance checks for research/pdf-edit/labels/*.json.
// usage: node research/pdf-edit/labels/check.mjs [--examples]
// Uses only the labels, corpus.json and the (non held-out) fixture sources. Does not use parse(), synctex or the resolver.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const corpus = JSON.parse(fs.readFileSync(path.join(repo, 'research/pdf-edit/corpus.json'), 'utf8'));
const KINDS = ['prose', 'math-inline', 'math-display', 'cite', 'ref', 'heading', 'caption'];
const shape = {
  prose: (t) => /[.!?]$/.test(t) && !/^\s*\\(begin|section|caption)/.test(t) && !/^\$.*\$$/s.test(t),
  'math-inline': (t) => /^\$[^$]+\$$/s.test(t),
  'math-display': (t) => /^\\begin\{(equation|align|gather|multline|eqnarray)\*?\}[\s\S]*\\end\{\1\*?\}$/.test(t) || /^\\\[[\s\S]*\\\]$/.test(t),
  cite: (t) => /^\\(auto|text|paren|)cite[a-z]*(\[[^\]]*\])*\{[^}]+\}$/.test(t),
  ref: (t) => /^\\(eq|auto|c|)ref\{[^}]+\}$/.test(t),
  heading: (t) => /^\\(sub)*section\*?\{[^}]+\}$/.test(t),
  caption: (t) => /^\\caption\{[^}]+\}$/.test(t),
};
// kinds that the paper's source simply does not contain (checked against the source, not assumed)
const present = {
  'math-display': /\\begin\{(equation|align|gather|multline)\*?\}|\\\[/,
  cite: /\\(auto|text|paren|)cite[a-z]*[\[{]/,
  ref: /\\(eq|auto|c|)ref\{/,
  caption: /\\caption\{/,
};
const examples = process.argv.includes('--examples');
let fail = 0;
const bad = (m) => { console.log('FAIL ' + m); fail++; };
const held = new Set(corpus.heldOut);
const names = corpus.papers.map((p) => path.basename(p.dir));
for (const name of names) {
  if (held.has(name)) { bad(name + ' is held out'); continue; }
  const jf = path.join(here, name + '.json');
  if (!fs.existsSync(jf)) { bad('missing ' + jf); continue; }
  const j = JSON.parse(fs.readFileSync(jf, 'utf8'));
  const dir = path.join(repo, 'fixtures', name);
  const n = j.points.length;
  if (n < 25 || n > 35) bad(`${name}: ${n} points, want 25-35`);
  const kinds = {}; let refused = 0;
  const srcs = fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.tex') && f !== 'aaa-icon.tex').map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  for (const [i, p] of j.points.entries()) {
    if (JSON.stringify(p).match(/real-acm|real-natbib/)) bad(`${name}#${i} mentions a held-out paper`);
    if (!(p.page >= 1) || !(p.x > 0 && p.x < 700) || !(p.y > 0 && p.y < 850)) bad(`${name}#${i} bad coordinates`);
    if (p.expected.refused) { refused++; continue; }
    const { file, from, to, kind } = p.expected;
    kinds[kind] = (kinds[kind] || 0) + 1;
    const buf = fs.readFileSync(path.join(dir, file));
    const text = buf.subarray(from, to).toString('utf8');
    if (!KINDS.includes(kind)) bad(`${name}#${i} unknown kind ${kind}`);
    else if (!shape[kind](text)) bad(`${name}#${i} span does not look like ${kind}: ${JSON.stringify(text)}`);
    if (examples) console.log(`${name} #${i} p${p.page} (${p.x},${p.y}) ${kind} ${file}[${from},${to}) ${JSON.stringify(text)}`);
  }
  if (refused < 3) bad(`${name}: only ${refused} refusals`);
  const absent = [];
  for (const k of KINDS) if (!kinds[k]) {
    if (present[k] && present[k].test(srcs)) bad(`${name}: no ${k} point but the source has one`);
    else absent.push(k);
  }
  console.log(`${name}: ${n} points ${JSON.stringify({ ...kinds, refused })}${absent.length ? ' | kinds absent from source: ' + absent.join(',') : ''}`);
}
console.log(fail ? `${fail} FAILURES` : 'ALL CHECKS PASSED');
process.exit(fail ? 1 : 0);
