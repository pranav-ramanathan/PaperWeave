// Source-side scanning for the labels: reads .tex/.aux only. Own code, no repo parser.
import fs from 'node:fs';
import path from 'node:path';

export const DISPLAY = new Set(['equation', 'equation*', 'align', 'align*', 'gather', 'gather*', 'multline', 'multline*', 'eqnarray', 'eqnarray*', 'flalign', 'flalign*', 'alignat', 'alignat*', 'displaymath']);
const blankKeepNl = (s) => s.replace(/[^\n]/g, ' ');

/** Comments, verbatim-like environments and \verb replaced by spaces; offsets and newlines preserved. */
export function strip(text) {
  let t = text.replace(/\\begin\{(verbatim\*?|lstlisting|minted|comment|filecontents\*?)\}[\s\S]*?\\end\{\1\}/g, (m) => blankKeepNl(m));
  t = t.replace(/\\verb\*?([^A-Za-z\s*])[^\n]*?\1/g, (m) => blankKeepNl(m));
  const lines = t.split('\n');
  return lines.map((ln) => {
    for (let i = 0; i < ln.length; i++) {
      if (ln[i] === '\\') { i++; continue; }
      if (ln[i] === '%') return ln.slice(0, i) + ' '.repeat(ln.length - i);
    }
    return ln;
  }).join('\n');
}

export function lineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}
export function lineOf(starts, i) { // 1-based line of char index i
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= i) lo = m; else hi = m - 1; }
  return lo + 1;
}
export function byteMap(text) { // char index -> utf8 byte offset (length+1 entries)
  const out = new Uint32Array(text.length + 1);
  let b = 0;
  for (let i = 0; i < text.length; i++) {
    out[i] = b;
    const cp = text.charCodeAt(i);
    if (cp < 0x80) b += 1; else if (cp < 0x800) b += 2; else if (cp >= 0xd800 && cp < 0xdc00) { b += 4; out[i + 1] = b; i++; } else b += 3;
  }
  out[text.length] = b;
  return out;
}

/** inline ($..$, \(..\)) and display (\[..\], $$..$$, listed environments) math spans. Inline math inside a display is not reported. */
export function scanMath(s, from = 0) {
  const inline = [], display = [];
  let i = from;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\') {
      const nx = s[i + 1];
      if (nx === '[') { const j = s.indexOf('\\]', i + 2); if (j < 0) break; display.push({ from: i, to: j + 2, env: '\\[' }); i = j + 2; continue; }
      if (nx === '(') { const j = s.indexOf('\\)', i + 2); if (j < 0) break; inline.push({ from: i, to: j + 2 }); i = j + 2; continue; }
      if (nx === 'b' && s.startsWith('\\begin{', i)) {
        const m = /^\\begin\{([A-Za-z]+\*?)\}/.exec(s.slice(i, i + 40));
        if (m && DISPLAY.has(m[1])) {
          const endTok = '\\end{' + m[1] + '}';
          const j = s.indexOf(endTok, i + m[0].length);
          if (j < 0) { i += 2; continue; }
          display.push({ from: i, to: j + endTok.length, env: m[1] });
          i = j + endTok.length; continue;
        }
      }
      i += 2; continue;
    }
    if (c === '$') {
      if (s[i + 1] === '$') { const j = s.indexOf('$$', i + 2); if (j < 0) break; display.push({ from: i, to: j + 2, env: '$$' }); i = j + 2; continue; }
      let k = i + 1, ok = false;
      for (; k < s.length; k++) {
        if (s[k] === '\\') { k++; continue; }
        if (s[k] === '$') { ok = true; break; }
        if (s[k] === '\n' && s[k + 1] === '\n') break;
      }
      if (ok) { inline.push({ from: i, to: k + 1 }); i = k + 1; continue; }
    }
    i++;
  }
  return { inline, display };
}

const CITE_NAME = /^(?:[Cc]ite(?:p|t|alp|alt|author|year|yearpar|num)?|[Pp]arencite|[Tt]extcite|[Aa]utocite|[Ff]ootcite)$/;
export function scanCites(s) {
  const out = [];
  const re = /\\([A-Za-z]+)(\*?)[ \t]*((?:\[[^\]\n]*\][ \t]*){0,2})\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(s))) {
    if (!CITE_NAME.test(m[1])) continue;
    const keys = m[4].split(',').map((k) => k.trim()).filter(Boolean);
    out.push({ from: m.index, to: m.index + m[0].length, keys, cmd: m[1] });
  }
  return out;
}

/** every .tex under dir with its text */
export function loadSources(dir) {
  const files = {};
  for (const f of fs.readdirSync(dir, { recursive: true })) {
    if (!String(f).endsWith('.tex')) continue;
    files[String(f)] = fs.readFileSync(path.join(dir, String(f)), 'utf8');
  }
  return files;
}
