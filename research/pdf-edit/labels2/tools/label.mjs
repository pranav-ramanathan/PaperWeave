// usage: node label.mjs <name> <sourceDir(abs)> <buildDir(abs)> <pdfBase> <extract.json> <out.json> [heldout]
// Builds click labels for cite / math-inline / math-display / refusals from:
//   source (.tex, .aux) + hyperref link annotations + SyncTeX leaf records + glyph/word boxes.
// Independent of scripts/pdf-edit/markers.ts, markmap.ts and packages/latex/src/resolve.ts (none imported).
import fs from 'node:fs';
import path from 'node:path';
import { loadSynctex } from './synctex.mjs';
import { strip, lineIndex, lineOf, byteMap, scanMath, scanCites, loadSources } from './src.mjs';

const [name, srcDir, buildDir, pdfBase, exFile, outFile, held] = process.argv.slice(2);
const px = JSON.parse(fs.readFileSync(exFile, 'utf8'));
const sx = loadSynctex(path.join(buildDir, pdfBase + '.synctex.gz'));
const drop = {};
const dropped = (k) => (drop[k] = (drop[k] || 0) + 1);
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const R = rng([...name].reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// ---- sources, keyed by synctex tag
const files = loadSources(srcDir);
const tagOf = {}; // tag -> relative file
for (const [t, p] of Object.entries(sx.inputs)) {
  const m = p.match(/^\/work\/(?:\.\/)?(.*)$/);
  if (m && files[m[1]] !== undefined) tagOf[t] = m[1];
  else {
    // build ran in <work>/<heldout/..> copy: path is relative to the paper dir in our scratch copies
    const rel = m && m[1];
    if (rel && files[rel] !== undefined) tagOf[t] = rel;
  }
}
const info = {};
for (const [rel, text] of Object.entries(files)) {
  const st = strip(text);
  const bm = byteMap(text);
  const starts = lineIndex(text);
  const doc = st.indexOf('\\begin{document}');
  const math = scanMath(st, doc >= 0 ? doc : 0);
  const cites = scanCites(st).filter((c) => doc < 0 || c.from > doc);
  info[rel] = { text, st, bm, starts, math, cites };
}
const fileTag = Object.fromEntries(Object.entries(tagOf).map(([t, f]) => [f, +t]));

// ---- per page synctex structures
const spages = new Map(sx.pages.map((p) => [p.n, p]));
const LEAF = new Set(['x', 'k', 'g', '$', 'h']);
const mathNodes = new Map(); // page -> [$ nodes]
const lineRecs = new Map(); // tag:line -> [{page, idx, node}] all $ nodes
for (const p of sx.pages) {
  const arr = [];
  p.nodes.forEach((n, idx) => { if (n.t === '$') { arr.push(n); const k = n.tag + ':' + n.line; if (!lineRecs.has(k)) lineRecs.set(k, []); lineRecs.get(k).push({ page: p.n, node: n, pos: arr.length - 1 }); } });
  mathNodes.set(p.n, arr);
}
const norm = (s) => s.replace(/ﬁ/g, 'fi').replace(/ﬂ/g, 'fl').replace(/ﬀ/g, 'ff').replace(/ﬃ/g, 'ffi').replace(/ﬄ/g, 'ffl').replace(/[’‘]/g, "'").toLowerCase();
const pageOf = (n) => px[n - 1];
const points = [];
const pieces = { cite: new Set(), 'math-inline': new Set(), 'math-display': new Set() };
function addPoint(page, x, y, rel, from, to, kind, clicked) {
  const I = info[rel];
  const exp = { file: rel, from: I.bm[from], to: I.bm[to], kind };
  points.push({ paper: name, page, x: +x.toFixed(2), y: +y.toFixed(2), expected: exp, clicked, piece: `${rel}:${exp.from}-${exp.to}` });
  pieces[kind].add(`${rel}:${exp.from}-${exp.to}`);
}

// ================= CITES =================
const aux = (() => { const f = fs.readdirSync(buildDir).find((x) => x === pdfBase + '.aux'); return f ? fs.readFileSync(path.join(buildDir, f), 'utf8') : ''; })();
const bibcite = {};
for (const m of aux.matchAll(/\\bibcite\{([^}]*)\}\{(.*)\}$/gm)) {
  const body = m[2];
  const mm = body.match(/^\{([^{}]*)\}\{([^{}]*)\}\{(.*)\}\{(.*)\}$/s);
  if (mm) bibcite[m[1]] = { num: mm[1], year: mm[2], short: mm[3].replace(/[{}~\\]|mbox|\s+\.|\.$/g, ' ').replace(/\s+/g, ' ').trim() };
  else if (/^[^{}]+$/.test(body)) bibcite[m[1]] = { num: body, year: '', short: '' };
}
// occurrences of each key by (rel -> list)
const citeOcc = []; // {rel, from,to, l0, l1, keys}
for (const [rel, I] of Object.entries(info)) for (const c of I.cites) citeOcc.push({ ...c, rel, l0: lineOf(I.starts, c.from), l1: lineOf(I.starts, c.to - 1) });
const occByKeyFile = new Map();
for (const o of citeOcc) for (const k of o.keys) { const key = k + '\0' + o.rel; if (!occByKeyFile.has(key)) occByKeyFile.set(key, []); occByKeyFile.get(key).push(o); }
const wordsIn = (page, r, pad = 0) => page.words.filter((w) => { const cx = (w.x0 + w.x1) / 2, cy = page.H - r.cy; return cx > r.x0 - pad && cx < r.x1 + pad && Math.abs((w.t + w.b) / 2 - (page.H - r.cyPdf)) < 6; });
let citeAnnots = 0;
const citeClicksByOcc = new Map();
for (const page of px) {
  const sp = spages.get(page.n === undefined ? page.page : page.page);
  if (!sp) continue;
  const leaves = sp.nodes.filter((n) => LEAF.has(n.t));
  for (const l of page.links) {
    const key = (l.dest || '').startsWith('cite.') ? l.dest.slice(5) : null;
    if (!key) continue;
    citeAnnots++;
    const [rx0, ry0, rx1, ry1] = l.rect; // PDF coords, bottom-left
    const ytop = page.H - ry1, ybot = page.H - ry0;
    const inside = leaves.filter((n) => n.x >= rx0 - 0.2 && n.x <= rx1 + 0.2 && n.y >= ytop - 0.5 && n.y <= ybot + 0.5);
    if (!inside.length) { dropped('cite: no synctex record inside the link rectangle'); continue; }
    const lineSet = new Map();
    for (const n of inside) lineSet.set(n.tag + ':' + n.line, n);
    // candidate occurrences: those of this key whose line range holds every record line
    let cands = null;
    for (const n of lineSet.values()) {
      const rel = tagOf[n.tag];
      if (!rel) { cands = []; break; }
      const here = (occByKeyFile.get(key + '\0' + rel) || []).filter((o) => o.l0 <= n.line && n.line <= o.l1);
      cands = cands === null ? here : cands.filter((o) => here.includes(o));
    }
    if (!cands || cands.length !== 1) { dropped(cands && cands.length > 1 ? 'cite: same key twice in the same source line window' : 'cite: no source occurrence of the key at the record line'); continue; }
    const occ = cands[0];
    // text check against \bibcite from the .aux
    const bc = bibcite[key];
    const ws = page.words.filter((w) => { const cx = (w.x0 + w.x1) / 2, cy = (w.t + w.b) / 2; return cx >= rx0 - 1 && cx <= rx1 + 1 && cy >= ytop - 3 && cy <= ybot + 3; });
    const txt = ws.map((w) => w.s).join(' ');
    if (!ws.length) { dropped('cite: no word inside the link rectangle'); continue; }
    if (!bc) { dropped('cite: key not in .aux'); continue; }
    const tokens = txt.split(/[^A-Za-z0-9]+/).filter(Boolean);
    const okText = tokens.includes(bc.num) || (bc.year && (tokens.includes(bc.year.replace(/[a-z]$/, '')) || tokens.includes(bc.year))) || (bc.short && norm(txt).includes(norm(bc.short.split(' ')[0])));
    if (!okText) { dropped('cite: link text does not show the \\bibcite number/year/author'); continue; }
    // up to two different word centres
    const chosen = ws.length === 1 ? [ws[0]] : [ws[0], ws[ws.length - 1]];
    const picks = [];
    for (const w of chosen) {
      const wide = w.x1 - w.x0;
      const xs = wide > 12 && chosen.length === 1 ? [w.x0 + wide * 0.3, w.x0 + wide * 0.7] : [(w.x0 + w.x1) / 2];
      for (const x of xs) { const xx = Math.min(Math.max(x, rx0 + 0.3), rx1 - 0.3); picks.push({ x: xx, w }); }
    }
    const seen = new Set();
    for (const pk of picks) {
      const kx = Math.round(pk.x);
      if (seen.has(kx)) continue; seen.add(kx);
      addPoint(page.page, pk.x, page.H - (pk.w.t + pk.w.b) / 2, occ.rel, occ.from, occ.to, 'cite', pk.w.s);
    }
  }
}

// ================= INLINE MATH =================
const inlineCands = [];
let mathSpans = 0;
for (const [rel, I] of Object.entries(info)) {
  const tag = fileTag[rel];
  if (tag === undefined) continue;
  const byLine = new Map();
  const cover = new Map(); // line -> number of spans (inline multi-line / display) touching it
  const spans = [...I.math.inline.map((s) => ({ ...s, k: 'i' })), ...I.math.display.map((s) => ({ ...s, k: 'd' }))];
  for (const s of spans) { s.l0 = lineOf(I.starts, s.from); s.l1 = lineOf(I.starts, s.to - 1); }
  for (const s of spans) {
    if (s.k === 'i' && s.l0 === s.l1) { if (!byLine.has(s.l0)) byLine.set(s.l0, []); byLine.get(s.l0).push(s); }
    else for (let l = s.l0; l <= s.l1; l++) cover.set(l, true);
  }
  for (const [line, list] of byLine) {
    mathSpans += list.length;
    if (cover.get(line)) { dropped('math-inline: line shares a multi-line or display math'); continue; }
    const recs = lineRecs.get(tag + ':' + line) || [];
    if (recs.length !== 2 * list.length) { if (process.env.DBG && (recs.length === 0 || recs.length === 2*list.length-1)) console.log('DBG', rel, line, list.length, recs.length, JSON.stringify(I.text.slice(list[0].from, list[0].to).slice(0,60))); dropped(`math-inline: ${list.length} source spans but ${recs.length} SyncTeX $ records on the line`); continue; }
    list.sort((a, b) => a.from - b.from);
    for (let i = 0; i < list.length; i++) {
      const a = recs[2 * i], b = recs[2 * i + 1];
      if (a.page !== b.page || b.pos !== a.pos + 1) { dropped('math-inline: on/off records are not adjacent on one page'); continue; }
      if (Math.abs(a.node.y - b.node.y) > 0.3 || b.node.x <= a.node.x + 0.5) { dropped('math-inline: math is split over two typeset lines'); continue; }
      if (i > 0 && recs[2 * i - 1].page === a.page && Math.abs(recs[2 * i - 1].node.y - a.node.y) < 0.3 && a.node.x < recs[2 * i - 1].node.x) { dropped('math-inline: records out of reading order'); continue; }
      inlineCands.push({ rel, span: list[i], page: a.page, x0: a.node.x, x1: b.node.x, ysync: a.node.y });
    }
  }
}
let ctxChecked = 0, ctxMismatch = 0;
const inlineOk = [];
for (const c of inlineCands) {
  const page = pageOf(c.page);
  const base = page.H - c.ysync;
  const items = page.items.filter((it) => it.x >= c.x0 - 0.3 && it.x + it.w <= c.x1 + 0.3 && it.w > 1.2 && Math.abs(it.y - base) <= 5 && it.s.trim() !== '');
  if (!items.length) { dropped('math-inline: no glyph item fully inside the math range'); continue; }
  // context check: the source word right before the $ against the PDF word right before the math
  const I = info[c.rel];
  const before = I.text.slice(Math.max(0, c.span.from - 40), c.span.from).replace(/[~\s]+$/, '');
  const mw = /(?:^|[^A-Za-z\\])([A-Za-z]{3,})$/.exec(before);
  if (mw) {
    const near = page.words.filter((w) => w.x1 <= c.x0 + 1 && w.x1 >= c.x0 - 14 && Math.abs((w.t + w.b) / 2 - (page.H - base) + 3) < 6);
    if (near.length) { ctxChecked++; const w = near[near.length - 1]; const pw = norm(w.s).replace(/[^a-z']/g, ''), sw = mw[1].toLowerCase(); if (pw.length >= 2 && !(sw.endsWith(pw) || pw.endsWith(sw))) { ctxMismatch++; if (process.env.DBG2 && ctxMismatch < 14) console.log('CTX', c.rel, c.span.from, JSON.stringify(before.slice(-25)), JSON.stringify(near.map((w) => w.s))); dropped('math-inline: word before the math differs between source and PDF'); continue; } }
  }
  inlineOk.push({ ...c, items });
}
// ================= DISPLAY MATH =================
const displayOk = [];
const eqNumbers = [];
for (const [rel, I] of Object.entries(info)) {
  const tag = fileTag[rel];
  if (tag === undefined) continue;
  for (const d of I.math.display) {
    if (d.env === '$$') continue;
    const a = lineOf(I.starts, d.from), b = lineOf(I.starts, d.to - 1);
    if (b - a < 2) { dropped('math-display: no inner source line'); continue; }
    const body = I.st.slice(d.from, d.to);
    const hasTag = /\\tag\b/.test(body);
    for (const sp of sx.pages) {
      const leaves = sp.nodes.filter((n) => LEAF.has(n.t) && n.t !== 'h');
      const inner = leaves.filter((n) => n.tag === tag && n.line > a && n.line < b);
      if (!inner.length) continue;
      const page = pageOf(sp.n);
      const own = leaves.filter((n) => n.tag === tag && n.line >= a && n.line <= b);
      const foreign = leaves.filter((n) => !(n.tag === tag && n.line >= a && n.line <= b));
      const cand = [];
      for (const it of page.items) {
        if (it.w < 1.2 || it.s.trim() === '') continue;
        const base = page.H - it.y;
        if (/^\(\d+(\.\d+)*[a-z]?\)$/.test(it.s.trim())) continue;
        const hit = inner.some((n) => Math.abs(n.y - base) < 1.2 && Math.abs(n.x - it.x) < 70 && n.x > it.x - 70);
        if (!hit) continue;
        // other source lines must not have records on this glyph
        if (foreign.some((n) => Math.abs(n.y - base) < 2 && n.x >= it.x - 1 && n.x <= it.x + it.w + 1)) continue;
        // some own record must sit at or before the glyph start on the same baseline (inside this display row)
        cand.push(it);
      }
      if (cand.length) displayOk.push({ rel, d, a, b, page: sp.n, cand });
      // equation numbers: "(n)" items with an own-line record at the same baseline and x
      if (!hasTag) for (const it of page.items) {
        const t = it.s.trim();
        if (!/^\(\d+(\.\d+)*[a-z]?\)$/.test(t) || it.w < 3) continue;
        const base = page.H - it.y;
        if (own.some((n) => Math.abs(n.y - base) < 2.5 && n.x >= it.x - 3 && n.x <= it.x + it.w + 3) && inner.length)
          eqNumbers.push({ page: sp.n, it, rel, d });
      }
    }
  }
}
// merge display candidates over pages for a piece
const dispByPiece = new Map();
for (const r of displayOk) { const k = r.rel + ':' + r.d.from; if (!dispByPiece.has(k)) dispByPiece.set(k, { rel: r.rel, d: r.d, items: [] }); for (const it of r.cand) dispByPiece.get(k).items.push({ page: r.page, it }); }

// ---- emit math points
const QUOTA = { inlinePieces: held ? 100 : 130 };
for (const c of shuffle(inlineOk).slice(0, QUOTA.inlinePieces)) {
  const its = c.items;
  const picks = its.length === 1 ? [its[0]] : its.length === 2 ? [its[0], its[1]] : [its[0], its[Math.floor(its.length / 2)], its[its.length - 1]].slice(0, 2 + (R() < 0.5 ? 1 : 0));
  const seen = new Set();
  for (const it of picks) {
    const x = it.x + it.w / 2;
    if (seen.has(Math.round(x))) continue; seen.add(Math.round(x));
    addPoint(c.page, x, it.y + Math.min(it.h, 10) * 0.3, c.rel, c.span.from, c.span.to, 'math-inline', it.s);
  }
}
for (const [, v] of dispByPiece) {
  // rows: group by baseline
  const items = v.items;
  const rows = new Map();
  for (const x of items) { const k = x.page + ':' + Math.round(x.it.y / 3); if (!rows.has(k)) rows.set(k, []); rows.get(k).push(x); }
  const rl = shuffle([...rows.values()]);
  const n = Math.min(rl.length, 3);
  for (let i = 0; i < n; i++) {
    const row = rl[i];
    const pick = row[Math.floor(R() * row.length)];
    addPoint(pick.page, pick.it.x + pick.it.w / 2, pick.it.y + Math.min(pick.it.h, 10) * 0.3, v.rel, v.d.from, v.d.to, 'math-display', pick.it.s);
  }
  if (rl.length === 1 && rl[0].length > 3) { // a long one-row formula: a second, distant glyph
    const row = rl[0]; const pick = row[row.length - 1];
    addPoint(pick.page, pick.it.x + pick.it.w / 2, pick.it.y + Math.min(pick.it.h, 10) * 0.3, v.rel, v.d.from, v.d.to, 'math-display', pick.it.s);
  }
}

// ================= REFUSALS =================
const refusals = [];
const refuse = (page, x, y, why, clicked) => points.push({ paper: name, page, x: +x.toFixed(2), y: +y.toFixed(2), expected: { refused: true, why }, clicked });
const linkRects = (page) => page.links.map((l) => ({ x0: l.rect[0], y0: l.rect[1], x1: l.rect[2], y1: l.rect[3] }));
const inLink = (page, w) => { const cx = (w.x0 + w.x1) / 2, cy = page.H - (w.t + w.b) / 2; return linkRects(page).some((r) => cx >= r.x0 - 0.5 && cx <= r.x1 + 0.5 && cy >= r.y0 - 1 && cy <= r.y1 + 1); };
const wordCenter = (page, w) => [(w.x0 + w.x1) / 2, page.H - (w.t + w.b) / 2];
const firstOnLine = (page, w) => !page.words.some((o) => o !== w && Math.abs((o.t + o.b) / 2 - (w.t + w.b) / 2) < 3 && o.x1 <= w.x0 + 0.5 && o.x1 > w.x0 - 30);
// equation numbers
const eqPick = shuffle(eqNumbers.filter((e, i, arr) => arr.findIndex((o) => o.page === e.page && o.it === e.it) === i)).slice(0, held ? 14 : 22);
for (const e of eqPick) { const page = pageOf(e.page); refuse(e.page, e.it.x + e.it.w / 2, e.it.y + 3, 'equation number', e.it.s); }
// bibliography brackets
const bibNums = new Set(Object.values(bibcite).map((b) => b.num));
const bibBr = [];
for (const page of px) for (const w of page.words) if (/^\[\d+\]$/.test(w.s) && bibNums.has(w.s.slice(1, -1)) && !inLink(page, w) && firstOnLine(page, w)) bibBr.push({ page, w });
for (const b of shuffle(bibBr).slice(0, held ? 12 : 20)) { const [x, y] = wordCenter(b.page, b.w); refuse(b.page.page, x, y, 'bibliography entry bracket label', b.w.s); }
// page numbers
const pn = [];
for (const page of px) {
  const c = page.words.filter((w) => /^\d{1,3}$/.test(w.s) && w.t > page.H - 70 && Math.abs((w.x0 + w.x1) / 2 - page.W / 2) < 30);
  if (c.length === 1) pn.push({ page, w: c[0], v: +c[0].s });
}
const offs = {};
for (const p of pn) { const o = p.v - p.page.page; offs[o] = (offs[o] || 0) + 1; }
const bestOff = Object.entries(offs).sort((a, b) => b[1] - a[1])[0];
if (bestOff && bestOff[1] >= 3) {
  const good = pn.filter((p) => p.v - p.page.page === +bestOff[0]);
  for (const p of shuffle(good).slice(0, 4)) { const [x, y] = wordCenter(p.page, p.w); refuse(p.page.page, x, y, 'page number', p.w.s); }
}
// section numbers: heading words from the source, number printed before the title
const secs = [];
for (const [rel, I] of Object.entries(info)) for (const m of I.st.matchAll(/\\(?:sub)*section\{([A-Za-z][A-Za-z0-9 ,:'-]{3,80})\}/g)) secs.push(m[1].trim());
const allWords = px.flatMap((p) => p.words.map((w, i) => ({ p, w, i })));
const secDone = new Set();
for (const title of shuffle(secs)) {
  if (secDone.size >= (held ? 4 : 6)) break;
  const tw = title.split(/\s+/).map((s) => norm(s).replace(/[^a-z0-9']/g, '')).filter(Boolean);
  if (tw.length < 2) continue;
  const hits = [];
  for (const pg of px) for (let i = 1; i + tw.length <= pg.words.length; i++) {
    let ok = true;
    for (let k = 0; k < tw.length; k++) if (norm(pg.words[i + k].s).replace(/[^a-z0-9']/g, '') !== tw[k]) { ok = false; break; }
    if (ok) hits.push({ pg, i });
  }
  if (hits.length !== 1) continue;
  const { pg, i } = hits[0];
  const prev = pg.words[i - 1], first = pg.words[i];
  if (!/^(\d+|[A-Z])(\.\d+)*\.?$/.test(prev.s) || Math.abs((prev.t + prev.b) / 2 - (first.t + first.b) / 2) > 3 || first.x0 - prev.x1 > 25 || first.x0 < prev.x1 || inLink(pg, prev)) continue;
  const [x, y] = wordCenter(pg, prev);
  refuse(pg.page, x, y, 'section number', prev.s);
  secDone.add(title);
}
// theorem-like and figure/table labels at the start of a line
let thm = 0;
for (const pg of shuffle(px)) {
  for (let i = 0; i + 1 < pg.words.length && thm < (held ? 5 : 8); i++) {
    const w = pg.words[i], n = pg.words[i + 1];
    if (!/^(Theorem|Lemma|Proposition|Corollary|Definition|Remark|Assumption|Example|Claim|Figure|Table|Algorithm|Fig\.)$/.test(w.s)) continue;
    if (!/^\d+(\.\d+)*[.:]?$/.test(n.s) || !/[.:]$/.test(n.s) && !/^\(/.test((pg.words[i + 2] || {}).s || '')) continue;
    if (Math.abs((w.t + w.b) / 2 - (n.t + n.b) / 2) > 2 || n.x0 - w.x1 > 8) continue;
    if (inLink(pg, w) || inLink(pg, n) || !firstOnLine(pg, w)) continue;
    const [x, y] = wordCenter(pg, n);
    refuse(pg.page, x, y, /^(Figure|Table|Algorithm|Fig\.)$/.test(w.s) ? 'figure/table/algorithm number' : 'theorem-like number', w.s + ' ' + n.s);
    thm++;
  }
}

// ---- write
const counts = {};
for (const p of points) { const k = p.expected.refused ? 'refused' : p.expected.kind; counts[k] = (counts[k] || 0) + 1; }
const out = {
  paper: name, sourceDir: path.relative('/Users/pranavr/Developer/Projects/PaperWeave', srcDir), heldOut: !!held,
  counts, pieceCount: Object.fromEntries(Object.entries(pieces).map(([k, v]) => [k, v.size])),
  universe: { citeAnnotations: citeAnnots, inlineSourceSpans: mathSpans, inlineMatched: inlineCands.length, inlineWithGlyphs: inlineOk.length, displaySourceEnvs: Object.values(info).reduce((a, I) => a + I.math.display.filter((d) => d.env !== '$$').length, 0), displayWithGlyphs: dispByPiece.size, inlineContextChecked: ctxChecked, inlineContextMismatch: ctxMismatch },
  dropped: drop,
  points,
};
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
console.log(name, JSON.stringify(counts), 'pieces', JSON.stringify(out.pieceCount), '\n  universe', JSON.stringify(out.universe), '\n  dropped', JSON.stringify(drop));
