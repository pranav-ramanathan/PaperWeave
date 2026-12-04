import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  pickedCompletion,
  snippetCompletion,
  type CloseBracketConfig,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from '@codemirror/autocomplete';
import { bracketMatching, codeFolding, foldGutter, foldService } from '@codemirror/language';
import { linter, lintGutter, setDiagnostics, type Diagnostic } from '@codemirror/lint';
import { EditorState, Prec, type Extension, type Text } from '@codemirror/state';
import { EditorView, keymap, ViewPlugin, type KeyBinding } from '@codemirror/view';
import { numbers, type Numbers } from './numbers';
import {
  getDiagnostics as defaultGetDiagnostics,
  onDiagnostics as defaultOnDiagnostics,
  requestCompile,
  type WorkspaceDiagnostic,
} from './workspace-bus';

export type CitationItem = {
  key: string;
  description: string;
  path: string;
};

export type CitationsResponse = {
  entries: CitationItem[];
  command?: string;
};

export type LabelItem = {
  key: string;
  path: string;
  line: number;
};

export type PictureItem = {
  path: string;
  target: string;
  caption?: string;
  alt?: string;
};

export type LatexFetchData = {
  citations?: () => Promise<CitationsResponse>;
  labels?: () => Promise<LabelItem[]>;
  pictures?: () => Promise<PictureItem[]>;
};

export type LatexExtensionOptions = {
  projectId: string;
  filePath: string;
  /**
   * The fold gutter's markers (default on). Off where the editor adds them itself (FileEditor
   * keeps them only while the source is shown); folding itself stays either way.
   */
  foldGutter?: boolean;
  fetchData?: LatexFetchData;
  cacheTtlMs?: number;
  onCompile?: () => void;
  getNumbers?: () => Numbers;
  getDiagnostics?: () => WorkspaceDiagnostic[];
  onDiagnostics?: (fn: (diags: WorkspaceDiagnostic[]) => void) => () => void;
};

export type LatexEnvironmentSpec = {
  name: string;
  detail: string;
};

export type LatexCommandSpec = {
  label: string;
  detail: string;
  snippet?: string;
  insert?: string;
  type?: string;
  reactivate?: boolean;
};

export const LATEX_ENVIRONMENTS: readonly LatexEnvironmentSpec[] = [
  { name: 'equation', detail: 'Numbered display equation' },
  { name: 'equation*', detail: 'Unnumbered display equation' },
  { name: 'align', detail: 'Multi-line aligned equations' },
  { name: 'align*', detail: 'Unnumbered aligned equations' },
  { name: 'figure', detail: 'Floating figure environment' },
  { name: 'table', detail: 'Floating table environment' },
  { name: 'itemize', detail: 'Bulleted list' },
  { name: 'enumerate', detail: 'Numbered list' },
  { name: 'theorem', detail: 'Theorem environment' },
  { name: 'proof', detail: 'Proof environment' },
  { name: 'abstract', detail: 'Paper abstract' },
  { name: 'verbatim', detail: 'Literal verbatim block' },
  { name: 'tabular', detail: 'Table grid cells' },
  { name: 'frame', detail: 'Beamer presentation slide' },
  { name: 'gather', detail: 'Centered multi-line equations' },
  { name: 'gather*', detail: 'Unnumbered centered equations' },
  { name: 'multline', detail: 'Wrapped long equation' },
  { name: 'cases', detail: 'Piecewise math cases' },
  { name: 'matrix', detail: 'Unbracketed matrix' },
  { name: 'pmatrix', detail: 'Parenthesized matrix' },
  { name: 'bmatrix', detail: 'Bracketed matrix' },
  { name: 'definition', detail: 'Definition environment' },
  { name: 'lemma', detail: 'Lemma environment' },
  { name: 'proposition', detail: 'Proposition environment' },
  { name: 'corollary', detail: 'Corollary environment' },
  { name: 'remark', detail: 'Remark environment' },
  { name: 'example', detail: 'Example environment' },
  { name: 'quote', detail: 'Short block quotation' },
  { name: 'quotation', detail: 'Multi-paragraph quotation' },
  { name: 'center', detail: 'Centered block' },
  { name: 'minipage', detail: 'Inline sub-page box' },
  { name: 'tikzpicture', detail: 'TikZ drawing canvas' },
  { name: 'thebibliography', detail: 'Manual bibliography list' },
  { name: 'appendix', detail: 'Appendix section' },
  { name: 'document', detail: 'Main document body' },
];

export const LATEX_COMMANDS: readonly LatexCommandSpec[] = [
  { label: '\\section{}', detail: 'Section heading', snippet: '\\section{${}}', type: 'keyword' },
  {
    label: '\\section*{}',
    detail: 'Unnumbered section heading',
    snippet: '\\section*{${}}',
    type: 'keyword',
  },
  {
    label: '\\subsection{}',
    detail: 'Subsection heading',
    snippet: '\\subsection{${}}',
    type: 'keyword',
  },
  {
    label: '\\subsection*{}',
    detail: 'Unnumbered subsection heading',
    snippet: '\\subsection*{${}}',
    type: 'keyword',
  },
  {
    label: '\\subsubsection{}',
    detail: 'Subsubsection heading',
    snippet: '\\subsubsection{${}}',
    type: 'keyword',
  },
  {
    label: '\\paragraph{}',
    detail: 'Paragraph heading',
    snippet: '\\paragraph{${}}',
    type: 'keyword',
  },
  { label: '\\part{}', detail: 'Part heading', snippet: '\\part{${}}', type: 'keyword' },
  { label: '\\chapter{}', detail: 'Chapter heading', snippet: '\\chapter{${}}', type: 'keyword' },
  { label: '\\textbf{}', detail: 'Bold text', snippet: '\\textbf{${}}', type: 'function' },
  { label: '\\textit{}', detail: 'Italic text', snippet: '\\textit{${}}', type: 'function' },
  { label: '\\emph{}', detail: 'Emphasized text', snippet: '\\emph{${}}', type: 'function' },
  { label: '\\texttt{}', detail: 'Monospace text', snippet: '\\texttt{${}}', type: 'function' },
  { label: '\\textsc{}', detail: 'Small caps text', snippet: '\\textsc{${}}', type: 'function' },
  {
    label: '\\underline{}',
    detail: 'Underlined text',
    snippet: '\\underline{${}}',
    type: 'function',
  },
  { label: '\\textrm{}', detail: 'Roman text', snippet: '\\textrm{${}}', type: 'function' },
  { label: '\\textsf{}', detail: 'Sans-serif text', snippet: '\\textsf{${}}', type: 'function' },
  {
    label: '\\label{}',
    detail: 'Define reference label',
    snippet: '\\label{${}}',
    type: 'keyword',
  },
  {
    label: '\\ref{}',
    detail: 'Cross-reference label',
    snippet: '\\ref{${}}',
    type: 'keyword',
    reactivate: true,
  },
  {
    label: '\\eqref{}',
    detail: 'Parenthesized equation reference',
    snippet: '\\eqref{${}}',
    type: 'keyword',
    reactivate: true,
  },
  {
    label: '\\pageref{}',
    detail: 'Page reference to label',
    snippet: '\\pageref{${}}',
    type: 'keyword',
    reactivate: true,
  },
  {
    label: '\\autoref{}',
    detail: 'Auto-typed reference',
    snippet: '\\autoref{${}}',
    type: 'keyword',
    reactivate: true,
  },
  {
    label: '\\cref{}',
    detail: 'Cleveref reference',
    snippet: '\\cref{${}}',
    type: 'keyword',
    reactivate: true,
  },
  {
    label: '\\cite{}',
    detail: 'Cite bibliography entry',
    snippet: '\\cite{${}}',
    type: 'keyword',
    reactivate: true,
  },
  {
    label: '\\citep{}',
    detail: 'Parenthetical citation',
    snippet: '\\citep{${}}',
    type: 'keyword',
    reactivate: true,
  },
  {
    label: '\\citet{}',
    detail: 'Textual citation',
    snippet: '\\citet{${}}',
    type: 'keyword',
    reactivate: true,
  },
  {
    label: '\\nocite{}',
    detail: 'Include uncited entry',
    snippet: '\\nocite{${}}',
    type: 'keyword',
    reactivate: true,
  },
  {
    label: '\\includegraphics{}',
    detail: 'Insert image file',
    snippet: '\\includegraphics{${}}',
    type: 'function',
    reactivate: true,
  },
  { label: '\\footnote{}', detail: 'Footnote text', snippet: '\\footnote{${}}', type: 'function' },
  { label: '\\caption{}', detail: 'Float caption', snippet: '\\caption{${}}', type: 'function' },
  { label: '\\centering', detail: 'Center float contents', insert: '\\centering', type: 'keyword' },
  {
    label: '\\begin{}',
    detail: 'Begin environment',
    snippet: '\\begin{${}}',
    type: 'keyword',
    reactivate: true,
  },
  { label: '\\item', detail: 'List item', insert: '\\item ', type: 'keyword' },
  { label: '\\frac{}{}', detail: 'Fraction', snippet: '\\frac{${1}}{${2}}', type: 'function' },
  { label: '\\sqrt{}', detail: 'Square root', snippet: '\\sqrt{${}}', type: 'function' },
  { label: '\\sum', detail: 'Summation operator', insert: '\\sum', type: 'constant' },
  { label: '\\prod', detail: 'Product operator', insert: '\\prod', type: 'constant' },
  { label: '\\int', detail: 'Integral operator', insert: '\\int', type: 'constant' },
  { label: '\\lim', detail: 'Limit operator', insert: '\\lim', type: 'constant' },
  { label: '\\infty', detail: 'Infinity symbol', insert: '\\infty', type: 'constant' },
  { label: '\\partial', detail: 'Partial derivative', insert: '\\partial', type: 'constant' },
  { label: '\\nabla', detail: 'Nabla / gradient', insert: '\\nabla', type: 'constant' },
  {
    label: '\\mathbb{}',
    detail: 'Blackboard bold math',
    snippet: '\\mathbb{${}}',
    type: 'function',
  },
  {
    label: '\\mathcal{}',
    detail: 'Calligraphic math',
    snippet: '\\mathcal{${}}',
    type: 'function',
  },
  { label: '\\mathrm{}', detail: 'Upright roman math', snippet: '\\mathrm{${}}', type: 'function' },
  { label: '\\mathbf{}', detail: 'Bold math', snippet: '\\mathbf{${}}', type: 'function' },
  { label: '\\text{}', detail: 'Text inside math mode', snippet: '\\text{${}}', type: 'function' },
  {
    label: '\\usepackage{}',
    detail: 'Load LaTeX package',
    snippet: '\\usepackage{${}}',
    type: 'keyword',
  },
  {
    label: '\\documentclass{}',
    detail: 'Document class',
    snippet: '\\documentclass{${}}',
    type: 'keyword',
  },
  { label: '\\title{}', detail: 'Document title', snippet: '\\title{${}}', type: 'keyword' },
  { label: '\\author{}', detail: 'Document author', snippet: '\\author{${}}', type: 'keyword' },
  { label: '\\date{}', detail: 'Document date', snippet: '\\date{${}}', type: 'keyword' },
  { label: '\\maketitle', detail: 'Render title block', insert: '\\maketitle', type: 'keyword' },
  {
    label: '\\tableofcontents',
    detail: 'Insert table of contents',
    insert: '\\tableofcontents',
    type: 'keyword',
  },
  {
    label: '\\bibliography{}',
    detail: 'BibTeX bibliography file',
    snippet: '\\bibliography{${}}',
    type: 'keyword',
  },
  {
    label: '\\bibliographystyle{}',
    detail: 'Bibliography style',
    snippet: '\\bibliographystyle{${}}',
    type: 'keyword',
  },
  {
    label: '\\input{}',
    detail: 'Include TeX file inline',
    snippet: '\\input{${}}',
    type: 'keyword',
  },
  {
    label: '\\include{}',
    detail: 'Include TeX chapter',
    snippet: '\\include{${}}',
    type: 'keyword',
  },
  { label: '\\alpha', detail: 'Greek alpha', insert: '\\alpha', type: 'constant' },
  { label: '\\beta', detail: 'Greek beta', insert: '\\beta', type: 'constant' },
  { label: '\\gamma', detail: 'Greek gamma', insert: '\\gamma', type: 'constant' },
  { label: '\\delta', detail: 'Greek delta', insert: '\\delta', type: 'constant' },
  { label: '\\epsilon', detail: 'Greek epsilon', insert: '\\epsilon', type: 'constant' },
  { label: '\\theta', detail: 'Greek theta', insert: '\\theta', type: 'constant' },
  { label: '\\lambda', detail: 'Greek lambda', insert: '\\lambda', type: 'constant' },
  { label: '\\mu', detail: 'Greek mu', insert: '\\mu', type: 'constant' },
  { label: '\\pi', detail: 'Greek pi', insert: '\\pi', type: 'constant' },
  { label: '\\sigma', detail: 'Greek sigma', insert: '\\sigma', type: 'constant' },
  { label: '\\omega', detail: 'Greek omega', insert: '\\omega', type: 'constant' },
  { label: '\\leq', detail: 'Less than or equal', insert: '\\leq', type: 'constant' },
  { label: '\\geq', detail: 'Greater than or equal', insert: '\\geq', type: 'constant' },
  { label: '\\neq', detail: 'Not equal', insert: '\\neq', type: 'constant' },
  { label: '\\approx', detail: 'Approximately equal', insert: '\\approx', type: 'constant' },
  { label: '\\equiv', detail: 'Equivalent', insert: '\\equiv', type: 'constant' },
  { label: '\\in', detail: 'Element of', insert: '\\in', type: 'constant' },
  { label: '\\notin', detail: 'Not element of', insert: '\\notin', type: 'constant' },
  { label: '\\subset', detail: 'Proper subset', insert: '\\subset', type: 'constant' },
  { label: '\\subseteq', detail: 'Subset or equal', insert: '\\subseteq', type: 'constant' },
  { label: '\\cup', detail: 'Set union', insert: '\\cup', type: 'constant' },
  { label: '\\cap', detail: 'Set intersection', insert: '\\cap', type: 'constant' },
  { label: '\\forall', detail: 'Universal quantifier', insert: '\\forall', type: 'constant' },
  { label: '\\exists', detail: 'Existential quantifier', insert: '\\exists', type: 'constant' },
  { label: '\\rightarrow', detail: 'Right arrow', insert: '\\rightarrow', type: 'constant' },
  { label: '\\Rightarrow', detail: 'Implies arrow', insert: '\\Rightarrow', type: 'constant' },
  {
    label: '\\leftrightarrow',
    detail: 'Bidirectional arrow',
    insert: '\\leftrightarrow',
    type: 'constant',
  },
  { label: '\\left(', detail: 'Auto-sized left paren', insert: '\\left(', type: 'constant' },
  { label: '\\right)', detail: 'Auto-sized right paren', insert: '\\right)', type: 'constant' },
];

const REACTIVATING_COMMAND_LABELS = new Set(
  LATEX_COMMANDS.filter((c) => c.reactivate).map((c) => c.label),
);

const DEFAULT_CACHE_TTL_MS = 30_000;

type CacheSlot<T> = {
  value: T | null;
  expiresAt: number;
  inflight: Promise<T> | null;
};

function makeSlot<T>(): CacheSlot<T> {
  return { value: null, expiresAt: 0, inflight: null };
}

async function fetchJson<T>(url: string, fallback: T): Promise<T> {
  if (typeof fetch !== 'function') return fallback;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

export type LatexDataCache = {
  getCitations: () => Promise<CitationsResponse>;
  getLabels: () => Promise<LabelItem[]>;
  getPictures: () => Promise<PictureItem[]>;
  clear: () => void;
};

export function createLatexDataCache(options: {
  projectId: string;
  fetchData?: LatexFetchData;
  cacheTtlMs?: number;
}): LatexDataCache {
  const ttl = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const encodedId = encodeURIComponent(options.projectId);
  const citationsSlot = makeSlot<CitationsResponse>();
  const labelsSlot = makeSlot<LabelItem[]>();
  const picturesSlot = makeSlot<PictureItem[]>();

  const loadSlot = async <T>(
    slot: CacheSlot<T>,
    loader: () => Promise<T>,
    fallback: T,
  ): Promise<T> => {
    const now = Date.now();
    if (slot.value !== null && now < slot.expiresAt) {
      return slot.value;
    }
    if (slot.inflight) {
      return slot.inflight;
    }
    const promise = loader()
      .then((data) => {
        slot.value = data;
        slot.expiresAt = Date.now() + ttl;
        slot.inflight = null;
        return data;
      })
      .catch(() => {
        slot.inflight = null;
        return slot.value ?? fallback;
      });
    slot.inflight = promise;
    return promise;
  };

  return {
    getCitations: () =>
      loadSlot(
        citationsSlot,
        async () => {
          const raw = options.fetchData?.citations
            ? await options.fetchData.citations()
            : await fetchJson<CitationsResponse>(`/projects/${encodedId}/citations`, {
                entries: [],
              });
          return {
            entries: Array.isArray(raw?.entries) ? raw.entries : [],
            command: raw?.command,
          };
        },
        { entries: [] },
      ),
    getLabels: () =>
      loadSlot(labelsSlot, async () => {
        const raw = options.fetchData?.labels
          ? await options.fetchData.labels()
          : await fetchJson<LabelItem[]>(`/projects/${encodedId}/labels`, []);
        return Array.isArray(raw) ? raw : [];
      }, []),
    getPictures: () =>
      loadSlot(picturesSlot, async () => {
        const raw = options.fetchData?.pictures
          ? await options.fetchData.pictures()
          : await fetchJson<PictureItem[]>(`/projects/${encodedId}/pictures`, []);
        return Array.isArray(raw) ? raw : [];
      }, []),
    clear: () => {
      citationsSlot.value = null;
      citationsSlot.expiresAt = 0;
      citationsSlot.inflight = null;
      labelsSlot.value = null;
      labelsSlot.expiresAt = 0;
      labelsSlot.inflight = null;
      picturesSlot.value = null;
      picturesSlot.expiresAt = 0;
      picturesSlot.inflight = null;
    },
  };
}

/**
 * Check whether the cursor on the current line falls after an unescaped `%` comment marker.
 */
function isInsideLatexComment(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos);
  const before = state.doc.sliceString(line.from, pos);
  for (let i = 0; i < before.length; i++) {
    if (before[i] === '\\') {
      i++;
      continue;
    }
    if (before[i] === '%') {
      return true;
    }
  }
  return false;
}

function countPrecedingBackslashes(text: string, index: number): number {
  let count = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) {
    count++;
  }
  return count;
}

function stripLatexComment(text: string): string {
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] === '%') {
      return text.slice(0, i);
    }
  }
  return text;
}

export function buildBeginEnvironmentInsert(
  envName: string,
  lineIndent = '',
): { text: string; cursorOffset: number } {
  const header = `${envName}}\n${lineIndent}\t`;
  const text = `${header}\n${lineIndent}\\end{${envName}}`;
  return { text, cursorOffset: header.length };
}

export function applyBeginEnvironment(
  view: EditorView,
  completion: Completion,
  from: number,
  to: number,
): void {
  const line = view.state.doc.lineAt(from);
  const indent = /^[\t ]*/.exec(line.text)?.[0] ?? '';
  const hasClosingBrace = view.state.doc.sliceString(to, to + 1) === '}';
  const replaceTo = hasClosingBrace ? to + 1 : to;
  const { text, cursorOffset } = buildBeginEnvironmentInsert(completion.label, indent);
  view.dispatch({
    changes: { from, to: replaceTo, insert: text },
    selection: { anchor: from + cursorOffset },
    annotations: pickedCompletion.of(completion),
    scrollIntoView: true,
  });
}

const CITE_BEFORE_RE = /\\(?:[a-zA-Z]*cite[a-zA-Z*]*|nocite)(?:\s*\[[^\]]*\])*\s*\{([^{}]*)$/;
const REF_BEFORE_RE =
  /\\(?:ref|eqref|pageref|autoref|cref|Cref|vref|Vref|fref|Fref|nameref|thmref|lemref|figref|tabref|secref|appref|subref)\*?\s*\{([^{}]*)$/;
const INCLUDEGRAPHICS_BEFORE_RE = /\\includegraphics\*?(?:\s*\[[^\]]*\])*\s*\{([^{}]*)$/;
const BEGIN_BEFORE_RE = /\\begin\s*\{([a-zA-Z*]*)$/;
const COMMAND_BEFORE_RE = /\\([a-zA-Z@]*)$/;

function argStartOffset(fullInner: string, pos: number): number {
  const lastComma = fullInner.lastIndexOf(',');
  if (lastComma < 0) {
    const leadingSpaces = /^\s*/.exec(fullInner)?.[0].length ?? 0;
    return pos - fullInner.length + leadingSpaces;
  }
  const afterComma = fullInner.slice(lastComma + 1);
  const leadingSpaces = /^\s*/.exec(afterComma)?.[0].length ?? 0;
  return pos - afterComma.length + leadingSpaces;
}

const COMMAND_COMPLETIONS: readonly Completion[] = LATEX_COMMANDS.map((cmd) => {
  if (cmd.snippet) {
    return snippetCompletion(cmd.snippet, {
      label: cmd.label,
      detail: cmd.detail,
      type: cmd.type ?? 'keyword',
    });
  }
  return {
    label: cmd.label,
    detail: cmd.detail,
    type: cmd.type ?? 'keyword',
    apply: cmd.insert ?? cmd.label,
  };
});

export function createLatexCompletionSource(options: {
  projectId: string;
  fetchData?: LatexFetchData;
  cacheTtlMs?: number;
  getNumbers?: () => Numbers;
  cache?: LatexDataCache;
}): CompletionSource {
  const cache =
    options.cache ??
    createLatexDataCache({
      projectId: options.projectId,
      fetchData: options.fetchData,
      cacheTtlMs: options.cacheTtlMs,
    });
  const readNumbers = options.getNumbers ?? numbers;

  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    if (isInsideLatexComment(context.state, context.pos)) {
      return null;
    }

    const citeMatch = context.matchBefore(CITE_BEFORE_RE);
    if (citeMatch) {
      const inner = CITE_BEFORE_RE.exec(citeMatch.text)?.[1] ?? '';
      const from = argStartOffset(inner, context.pos);
      const { entries } = await cache.getCitations();
      if (context.aborted) return null;

      const seen = new Set<string>();
      const completionOptions: Completion[] = [];
      for (const entry of entries) {
        if (!entry.key || seen.has(entry.key)) continue;
        seen.add(entry.key);
        completionOptions.push({
          label: entry.key,
          type: 'constant',
          detail: entry.description || entry.path,
          info: entry.path ? `${entry.description}\n(${entry.path})` : entry.description,
        });
      }
      return {
        from,
        to: context.pos,
        options: completionOptions,
        validFor: /^[a-zA-Z0-9_.:+-]*$/,
      };
    }

    const refMatch = context.matchBefore(REF_BEFORE_RE);
    if (refMatch) {
      const inner = REF_BEFORE_RE.exec(refMatch.text)?.[1] ?? '';
      const from = argStartOffset(inner, context.pos);
      const labels = await cache.getLabels();
      if (context.aborted) return null;

      const pdfNums = readNumbers().labels;
      const seen = new Set<string>();
      const completionOptions: Completion[] = [];
      for (const item of labels) {
        if (!item.key || seen.has(item.key)) continue;
        seen.add(item.key);
        const numInfo = pdfNums[item.key];
        const numberText = numInfo?.number
          ? `number ${numInfo.number}${numInfo.page ? `, p. ${numInfo.page}` : ''}`
          : '';
        completionOptions.push({
          label: item.key,
          type: 'variable',
          detail: numberText ? `${numberText} (${item.path})` : `${item.path}:${item.line}`,
          info: `${item.path}:${item.line}${numberText ? ` — PDF ${numberText}` : ''}`,
        });
      }
      return {
        from,
        to: context.pos,
        options: completionOptions,
        validFor: /^[a-zA-Z0-9_.:+-]*$/,
      };
    }

    const imgMatch = context.matchBefore(INCLUDEGRAPHICS_BEFORE_RE);
    if (imgMatch) {
      const inner = INCLUDEGRAPHICS_BEFORE_RE.exec(imgMatch.text)?.[1] ?? '';
      const leadingSpaces = /^\s*/.exec(inner)?.[0].length ?? 0;
      const from = context.pos - inner.length + leadingSpaces;
      const pictures = await cache.getPictures();
      if (context.aborted) return null;

      const seen = new Set<string>();
      const completionOptions: Completion[] = [];
      for (const pic of pictures) {
        const value = pic.target || pic.path;
        if (!value || seen.has(value)) continue;
        seen.add(value);
        completionOptions.push({
          label: value,
          type: 'property',
          detail: pic.caption ?? (pic.path !== value ? pic.path : 'image'),
          info: pic.alt || pic.caption || pic.path,
        });
      }
      return {
        from,
        to: context.pos,
        options: completionOptions,
        validFor: /^[^{}]*$/,
      };
    }

    const beginMatch = context.matchBefore(BEGIN_BEFORE_RE);
    if (beginMatch) {
      const envPrefix = BEGIN_BEFORE_RE.exec(beginMatch.text)?.[1] ?? '';
      const from = context.pos - envPrefix.length;
      return {
        from,
        to: context.pos,
        options: LATEX_ENVIRONMENTS.map((env) => ({
          label: env.name,
          type: 'type',
          detail: env.detail,
          apply: applyBeginEnvironment,
        })),
        validFor: /^[a-zA-Z*]*$/,
      };
    }

    const cmdMatch = context.matchBefore(COMMAND_BEFORE_RE);
    if (cmdMatch) {
      const line = context.state.doc.lineAt(context.pos);
      const relStart = cmdMatch.from - line.from;
      if (countPrecedingBackslashes(line.text, relStart) % 2 === 1) {
        return null;
      }
      return {
        from: cmdMatch.from,
        to: context.pos,
        options: COMMAND_COMPLETIONS,
        validFor: /^\\[a-zA-Z@*]*$/,
      };
    }

    if (context.explicit) {
      return {
        from: context.pos,
        to: context.pos,
        options: COMMAND_COMPLETIONS,
        validFor: /^\\[a-zA-Z@*]*$/,
      };
    }

    return null;
  };
}

const ENV_TOKEN_RE = /\\(begin|end)\s*\{([^}]+)\}/g;
const SECTION_LINE_RE = /^\s*\\(part|chapter|section|subsection|subsubsection)(?![a-zA-Z@])/;
const SECTION_LEVELS: Record<string, number> = {
  part: 0,
  chapter: 1,
  section: 2,
  subsection: 3,
  subsubsection: 4,
};

/**
 * Compute foldable CodeMirror range for LaTeX `\begin{env}...\end{env}` blocks and section headings.
 */
export function latexFoldRange(
  state: EditorState,
  lineStart: number,
  _lineEnd: number,
): { from: number; to: number } | null {
  const doc = state.doc;
  const startLine = doc.lineAt(lineStart);
  const startCode = stripLatexComment(startLine.text);

  // Check for an unclosed \begin{env} starting on this line.
  const openStack: string[] = [];
  ENV_TOKEN_RE.lastIndex = 0;
  for (let m = ENV_TOKEN_RE.exec(startCode); m; m = ENV_TOKEN_RE.exec(startCode)) {
    if (countPrecedingBackslashes(startCode, m.index) % 2 === 1) continue;
    const kind = m[1];
    const env = m[2].trim();
    if (kind === 'begin') {
      openStack.push(env);
    } else if (kind === 'end') {
      const idx = openStack.lastIndexOf(env);
      if (idx >= 0) openStack.splice(idx, 1);
    }
  }

  if (openStack.length > 0) {
    const targetEnv = openStack[openStack.length - 1];
    let depth = 1;
    for (let ln = startLine.number + 1; ln <= doc.lines; ln++) {
      const nextLine = doc.line(ln);
      // `\begin{document}` is matched at the file's end, and the gutter asks at every change: a
      // line that does not name the environment cannot open or close it, and is not read further.
      if (!nextLine.text.includes(targetEnv)) continue;
      const nextCode = stripLatexComment(nextLine.text);
      ENV_TOKEN_RE.lastIndex = 0;
      for (let m = ENV_TOKEN_RE.exec(nextCode); m; m = ENV_TOKEN_RE.exec(nextCode)) {
        if (countPrecedingBackslashes(nextCode, m.index) % 2 === 1) continue;
        if (m[2].trim() !== targetEnv) continue;
        if (m[1] === 'begin') {
          depth++;
        } else {
          depth--;
          if (depth === 0) {
            const to = nextLine.from - 1;
            return to > startLine.to ? { from: startLine.to, to } : null;
          }
        }
      }
    }
  }

  // Check for a sectioning heading (\part ... \subsubsection).
  const secMatch = SECTION_LINE_RE.exec(startCode);
  if (secMatch) {
    const level = SECTION_LEVELS[secMatch[1]];
    let lastNonEmptyTo = startLine.to;

    for (let ln = startLine.number + 1; ln <= doc.lines; ln++) {
      const nextLine = doc.line(ln);
      const nextCode = stripLatexComment(nextLine.text);

      const nextSec = SECTION_LINE_RE.exec(nextCode);
      if (nextSec && SECTION_LEVELS[nextSec[1]] <= level) {
        break;
      }
      if (/^\s*\\end\s*\{document\}/.test(nextCode)) {
        break;
      }
      if (level >= 1 && /^\s*\\appendix(?![a-zA-Z@])/.test(nextCode)) {
        break;
      }
      if (nextLine.text.trim().length > 0) {
        lastNonEmptyTo = nextLine.to;
      }
    }

    return lastNonEmptyTo > startLine.to ? { from: startLine.to, to: lastNonEmptyTo } : null;
  }

  return null;
}

export function normalizeDiagnosticPath(path: string): string {
  return path
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/');
}

export function diagnosticMatchesFile(diagFile: string | undefined, filePath: string): boolean {
  if (!diagFile) return false;
  const normDiag = normalizeDiagnosticPath(diagFile);
  const normFile = normalizeDiagnosticPath(filePath);
  if (!normDiag || !normFile) return false;
  if (normDiag === normFile) return true;
  if (normFile.endsWith(`/${normDiag}`)) return true;
  if (normDiag.endsWith(`/${normFile}`)) return true;
  return false;
}

export function mapDiagnosticsToCodeMirror(
  diagnostics: readonly WorkspaceDiagnostic[],
  doc: Text,
  filePath: string,
): Diagnostic[] {
  const mapped: Diagnostic[] = [];
  for (const diag of diagnostics) {
    if (!diagnosticMatchesFile(diag.file, filePath)) continue;
    const rawLine = typeof diag.line === 'number' && Number.isFinite(diag.line) ? diag.line : 1;
    const clampedLine = Math.max(1, Math.min(doc.lines, Math.trunc(rawLine)));
    const lineInfo = doc.line(clampedLine);
    mapped.push({
      from: lineInfo.from,
      to: lineInfo.to,
      severity: diag.severity,
      message: diag.message,
      ...(diag.source ? { source: diag.source } : {}),
    });
  }
  return mapped;
}

export function createLatexCompileKeymap(
  onCompile: () => void = requestCompile,
): readonly KeyBinding[] {
  const trigger = () => {
    onCompile();
    return true;
  };
  return [
    { key: 'Mod-s', preventDefault: true, run: trigger },
    { key: 'Mod-Enter', preventDefault: true, run: trigger },
  ];
}

const LATEX_CLOSE_BRACKET_CONFIG: CloseBracketConfig = {
  brackets: ['(', '[', '{', '$'],
  before: ')]}:;>$',
};

export function createLatexExtensions(options: LatexExtensionOptions): Extension[] {
  const readDiagnostics = options.getDiagnostics ?? defaultGetDiagnostics;
  const subscribeDiagnostics = options.onDiagnostics ?? defaultOnDiagnostics;
  const onCompile = options.onCompile ?? requestCompile;

  const completionSource = createLatexCompletionSource({
    projectId: options.projectId,
    fetchData: options.fetchData,
    cacheTtlMs: options.cacheTtlMs,
    getNumbers: options.getNumbers,
  });

  const diagnosticsSyncPlugin = ViewPlugin.fromClass(
    class {
      private destroyed = false;
      private readonly unsubscribe: () => void;

      constructor(view: EditorView) {
        const pushDiagnostics = (diags: WorkspaceDiagnostic[]) => {
          if (this.destroyed) return;
          const mapped = mapDiagnosticsToCodeMirror(diags, view.state.doc, options.filePath);
          view.dispatch(setDiagnostics(view.state, mapped));
        };

        this.unsubscribe = subscribeDiagnostics((diags) => {
          pushDiagnostics(diags);
        });

        const initial = readDiagnostics();
        if (initial.length > 0) {
          queueMicrotask(() => {
            pushDiagnostics(readDiagnostics());
          });
        }
      }

      destroy() {
        this.destroyed = true;
        this.unsubscribe();
      }
    },
  );

  return [
    EditorState.languageData.of(() => [
      {
        closeBrackets: LATEX_CLOSE_BRACKET_CONFIG,
        commentTokens: { line: '%' },
      },
    ]),
    autocompletion({
      override: [completionSource],
      activateOnCompletion: (completion) => REACTIVATING_COMMAND_LABELS.has(completion.label),
    }),
    closeBrackets(),
    keymap.of([...closeBracketsKeymap]),
    bracketMatching(),
    options.foldGutter === false ? codeFolding() : foldGutter(),
    foldService.of(latexFoldRange),
    linter(
      (view) => mapDiagnosticsToCodeMirror(readDiagnostics(), view.state.doc, options.filePath),
      { delay: 200 },
    ),
    lintGutter(),
    diagnosticsSyncPlugin,
    Prec.high(keymap.of([...createLatexCompileKeymap(onCompile)])),
  ];
}
