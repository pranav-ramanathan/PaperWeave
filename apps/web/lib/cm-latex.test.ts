import { CompletionContext, insertBracket, pickedCompletion } from '@codemirror/autocomplete';
import { foldable } from '@codemirror/language';
import { EditorState, type Transaction } from '@codemirror/state';
import { keymap, type EditorView, type KeyBinding } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  applyBeginEnvironment,
  buildBeginEnvironmentInsert,
  createLatexCompileKeymap,
  createLatexCompletionSource,
  createLatexExtensions,
  diagnosticMatchesFile,
  LATEX_COMMANDS,
  LATEX_ENVIRONMENTS,
  latexFoldRange,
  mapDiagnosticsToCodeMirror,
  normalizeDiagnosticPath,
  type CitationsResponse,
  type LabelItem,
  type PictureItem,
} from './cm-latex';
import { setNumbers } from './numbers';
import {
  onCompileRequested,
  publishDiagnostics,
  resetWorkspaceBusForTest,
  type WorkspaceDiagnostic,
} from './workspace-bus';

beforeEach(() => {
  resetWorkspaceBusForTest();
  setNumbers({ labels: {}, known: false, stale: false });
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetWorkspaceBusForTest();
  setNumbers({ labels: {}, known: false, stale: false });
});

describe('context-aware autocomplete', () => {
  test('completes \\cite{, \\citep{, \\citet{ and comma-separated keys with cached BibTeX entries', async () => {
    const citationsSpy = vi.fn<() => Promise<CitationsResponse>>().mockResolvedValue({
      command: 'cite',
      entries: [
        {
          key: 'knuth1984',
          description: 'Knuth 1984. Literate Programming',
          path: 'refs.bib',
        },
        {
          key: 'lamport1994',
          description: 'Lamport 1994. LaTeX: A Document Preparation System',
          path: 'refs.bib',
        },
        {
          key: 'knuth1984',
          description: 'Duplicate entry should be deduplicated',
          path: 'other.bib',
        },
      ],
    });

    const source = createLatexCompletionSource({
      projectId: 'proj-1',
      fetchData: { citations: citationsSpy },
    });

    for (const prefix of ['\\cite{knu', '\\citep[see]{knu', '\\citet{']) {
      const state = EditorState.create({ doc: prefix });
      const result = await source(new CompletionContext(state, prefix.length, false));
      expect(result).not.toBeNull();
      expect(result!.from).toBe(prefix.endsWith('{') ? prefix.length : prefix.length - 3);
      expect(result!.to).toBe(prefix.length);
      expect(result!.options.map((o) => o.label)).toEqual(['knuth1984', 'lamport1994']);
      expect(result!.options[0].detail).toContain('Literate Programming');
      expect(result!.options[0].info).toContain('refs.bib');
    }

    // Multiple comma-separated citation keys only replace the trailing key.
    const multi = '\\cite{knuth1984, lam';
    const multiState = EditorState.create({ doc: multi });
    const multiResult = await source(new CompletionContext(multiState, multi.length, false));
    expect(multiResult).not.toBeNull();
    expect(multiResult!.from).toBe(multi.indexOf('lam'));
    expect(multiResult!.to).toBe(multi.length);

    // Cached across repeated triggers.
    expect(citationsSpy).toHaveBeenCalledTimes(1);
  });

  test('completes \\ref{, \\eqref{, \\pageref{, \\autoref{, \\cref{ and overlays numbers()', async () => {
    const labelsSpy = vi.fn<() => Promise<LabelItem[]>>().mockResolvedValue([
      { key: 'eq:energy', path: 'main.tex', line: 18 },
      { key: 'fig:arch', path: 'sections/method.tex', line: 42 },
      { key: 'sec:intro', path: 'main.tex', line: 9 },
    ]);

    setNumbers({
      known: true,
      stale: false,
      labels: {
        'eq:energy': { number: '1', page: '2' },
        'fig:arch': { number: '3', page: '4' },
      },
    });

    const source = createLatexCompletionSource({
      projectId: 'proj-1',
      fetchData: { labels: labelsSpy },
    });

    for (const doc of ['\\ref{eq:', '\\eqref{eq:', '\\pageref{', '\\autoref{', '\\cref{']) {
      const state = EditorState.create({ doc });
      const result = await source(new CompletionContext(state, doc.length, false));
      expect(result).not.toBeNull();
      expect(result!.options.map((o) => o.label)).toEqual(['eq:energy', 'fig:arch', 'sec:intro']);
      expect(result!.options[0].detail).toContain('number 1');
      expect(result!.options[0].detail).toContain('p. 2');
      expect(result!.options[2].detail).toBe('main.tex:9');
    }

    // Should not falsely trigger label autocomplete on \href{...}.
    const hrefDoc = '\\href{https://example.com';
    const hrefResult = await source(
      new CompletionContext(EditorState.create({ doc: hrefDoc }), hrefDoc.length, false),
    );
    expect(hrefResult).toBeNull();

    expect(labelsSpy).toHaveBeenCalledTimes(1);
  });

  test('completes \\includegraphics{ and \\includegraphics[...]{ with pictures', async () => {
    const picturesSpy = vi.fn<() => Promise<PictureItem[]>>().mockResolvedValue([
      { path: 'figures/plot.png', target: 'figures/plot.png', caption: 'Latency CDF' },
      { path: 'charts/bars.pdf', target: 'charts/bars.pdf', alt: 'Throughput bars' },
    ]);

    const source = createLatexCompletionSource({
      projectId: 'proj-1',
      fetchData: { pictures: picturesSpy },
    });

    const doc = '\\includegraphics[width=0.8\\linewidth]{fig';
    const result = await source(
      new CompletionContext(EditorState.create({ doc }), doc.length, false),
    );
    expect(result).not.toBeNull();
    expect(result!.from).toBe(doc.indexOf('fig'));
    expect(result!.options.map((o) => o.label)).toEqual(['figures/plot.png', 'charts/bars.pdf']);
    expect(result!.options[0].detail).toBe('Latency CDF');
    expect(result!.options[1].info).toBe('Throughput bars');

    // Inside options brackets [...], do not complete image paths.
    const inOpts = '\\includegraphics[width=';
    const optResult = await source(
      new CompletionContext(EditorState.create({ doc: inOpts }), inOpts.length, false),
    );
    expect(optResult).toBeNull();
  });

  test('completes \\begin{ environments and inserts \\begin{env}\\n\\t\\n\\end{env} with cursor inside', async () => {
    const source = createLatexCompletionSource({ projectId: 'proj-1' });
    const doc = '  \\begin{eq';
    const state = EditorState.create({ doc });
    const result = await source(new CompletionContext(state, doc.length, false));
    expect(result).not.toBeNull();
    expect(result!.from).toBe(doc.indexOf('eq'));

    const labels = result!.options.map((o) => o.label);
    for (const requiredEnv of [
      'equation',
      'align',
      'figure',
      'table',
      'itemize',
      'enumerate',
      'theorem',
      'proof',
      'abstract',
      'verbatim',
      'tabular',
      'frame',
    ]) {
      expect(labels).toContain(requiredEnv);
    }

    // Pure helper produces exact indent-preserving snippet and cursor offset.
    const plain = buildBeginEnvironmentInsert('equation');
    expect(plain.text).toBe('equation}\n\t\n\\end{equation}');
    expect(plain.text.slice(0, plain.cursorOffset)).toBe('equation}\n\t');

    // applyBeginEnvironment handles both unclosed and closeBrackets-closed braces.
    const closedDoc = '  \\begin{eq}';
    let currentState = EditorState.create({ doc: closedDoc });
    const fakeView = {
      get state() {
        return currentState;
      },
      dispatch(spec: Parameters<EditorState['update']>[0]) {
        currentState = currentState.update(spec).state;
      },
    } as unknown as EditorView;

    const eqOption = result!.options.find((o) => o.label === 'equation')!;
    applyBeginEnvironment(fakeView, eqOption, 9, 11);

    expect(currentState.doc.toString()).toBe('  \\begin{equation}\n  \t\n  \\end{equation}');
    const cursor = currentState.selection.main.head;
    expect(currentState.doc.sliceString(0, cursor)).toBe('  \\begin{equation}\n  \t');
    expect(currentState.doc.sliceString(cursor)).toBe('\n  \\end{equation}');
  });

  test('completes common LaTeX commands on \\ and ignores comments and \\\\ linebreaks', async () => {
    const source = createLatexCompletionSource({ projectId: 'proj-1' });
    const doc = '\\sec';
    const state = EditorState.create({ doc });
    const result = await source(new CompletionContext(state, doc.length, false));
    expect(result).not.toBeNull();
    expect(result!.from).toBe(0);
    const labels = result!.options.map((o) => o.label);
    for (const cmd of [
      '\\section{}',
      '\\subsection{}',
      '\\textbf{}',
      '\\emph{}',
      '\\label{}',
      '\\ref{}',
      '\\eqref{}',
      '\\cite{}',
      '\\includegraphics{}',
      '\\footnote{}',
      '\\frac{}{}',
      '\\sum',
      '\\int',
      '\\mathbb{}',
      '\\item',
    ]) {
      expect(labels).toContain(cmd);
    }
    expect(LATEX_COMMANDS.length).toBeGreaterThanOrEqual(30);
    expect(LATEX_ENVIRONMENTS.length).toBeGreaterThanOrEqual(15);

    // Test snippet application places cursor inside braces.
    const secOption = result!.options.find((o) => o.label === '\\section{}')!;
    expect(typeof secOption.apply).toBe('function');
    let currentState = state;
    const applyFn = secOption.apply as (
      view: { state: EditorState; dispatch: (tr: Transaction) => void },
      completion: typeof secOption,
      from: number,
      to: number,
    ) => void;
    applyFn(
      {
        get state() {
          return currentState;
        },
        dispatch(tr) {
          currentState = tr.state;
        },
      },
      secOption,
      0,
      doc.length,
    );
    expect(currentState.doc.toString()).toBe('\\section{}');
    expect(currentState.selection.main.head).toBe('\\section{'.length);

    // Line break `\\` followed by text is not a command completion.
    const linebreakDoc = 'First line\\\\sec';
    const lbResult = await source(
      new CompletionContext(EditorState.create({ doc: linebreakDoc }), linebreakDoc.length, false),
    );
    expect(lbResult).toBeNull();

    // Commented out triggers return null, whereas escaped `\%` allows completion.
    const commentedDoc = '% \\cite{knu';
    expect(
      await source(
        new CompletionContext(
          EditorState.create({ doc: commentedDoc }),
          commentedDoc.length,
          false,
        ),
      ),
    ).toBeNull();

    const escapedPctDoc = '50\\% \\sec';
    expect(
      await source(
        new CompletionContext(
          EditorState.create({ doc: escapedPctDoc }),
          escapedPctDoc.length,
          false,
        ),
      ),
    ).not.toBeNull();
  });

  test('falls back to default fetch endpoints and recovers when a request fails', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            entries: [{ key: 'shapiro2011', description: 'CRDTs', path: 'main.bib' }],
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const source = createLatexCompletionSource({ projectId: 'p/1' });
    const state = EditorState.create({ doc: '\\cite{' });

    const first = await source(new CompletionContext(state, 6, false));
    expect(first?.options).toEqual([]);

    // Next attempt retries instead of caching the error.
    const second = await source(new CompletionContext(state, 6, false));
    expect(second?.options.map((o) => o.label)).toEqual(['shapiro2011']);
    expect(fetchMock).toHaveBeenCalledWith('/projects/p%2F1/citations');
  });
});

describe('auto-closing brackets and LaTeX folding', () => {
  test('auto-closes {}, [], (), $$ without auto-closing single quotes', () => {
    const extensions = createLatexExtensions({ projectId: 'proj-1', filePath: 'main.tex' });

    for (const [open, pair] of [
      ['{', '{}'],
      ['[', '[]'],
      ['(', '()'],
      ['$', '$$'],
    ] as const) {
      const state = EditorState.create({ doc: '', extensions });
      const tr = insertBracket(state, open);
      expect(tr).not.toBeNull();
      expect(tr!.state.doc.toString()).toBe(pair);
      expect(tr!.state.selection.main.head).toBe(1);
    }

    // Prime / apostrophe in LaTeX math (e.g. f'(x)) should NOT auto-close.
    const primeState = EditorState.create({ doc: 'f', selection: { anchor: 1 }, extensions });
    expect(insertBracket(primeState, "'")).toBeNull();
  });

  test('folds \\begin{env}...\\end{env} blocks and \\section blocks', () => {
    const doc = [
      '\\section{Introduction}',
      'Opening paragraph.',
      '\\subsection{Motivation}',
      'Details here.',
      '',
      '\\begin{figure}[ht]',
      '  \\begin{center}',
      '    \\includegraphics{a.png}',
      '  \\end{center}',
      '\\end{figure}',
      '',
      '\\section{Conclusion}',
      'Final words.',
    ].join('\n');

    const state = EditorState.create({
      doc,
      extensions: createLatexExtensions({ projectId: 'proj-1', filePath: 'main.tex' }),
    });

    // Fold \section{Introduction} up to the line before \section{Conclusion} (excluding blank line).
    const introLine = state.doc.line(1);
    const introFold = foldable(state, introLine.from, introLine.to);
    expect(introFold).toEqual({
      from: introLine.to,
      to: state.doc.line(10).to,
    });

    // Fold \subsection{Motivation} up to end of line 10 (before \section{Conclusion}).
    const subLine = state.doc.line(3);
    const subFold = latexFoldRange(state, subLine.from, subLine.to);
    expect(subFold).toEqual({
      from: subLine.to,
      to: state.doc.line(10).to,
    });

    // Fold outer \begin{figure}...\end{figure}.
    const figLine = state.doc.line(6);
    const figFold = foldable(state, figLine.from, figLine.to);
    expect(figFold).toEqual({
      from: figLine.to,
      to: state.doc.line(9).to,
    });

    // Fold inner \begin{center}...\end{center}.
    const centerLine = state.doc.line(7);
    const centerFold = foldable(state, centerLine.from, centerLine.to);
    expect(centerFold).toEqual({
      from: centerLine.to,
      to: state.doc.line(8).to,
    });
  });
});

describe('diagnostics mapping and path matching', () => {
  test('matches exact, normalized, container-prefixed, and basename paths while rejecting different directories', () => {
    expect(normalizeDiagnosticPath('  ./sections\\\\intro.tex  ')).toBe('sections/intro.tex');

    expect(diagnosticMatchesFile('main.tex', 'main.tex')).toBe(true);
    expect(diagnosticMatchesFile('./main.tex', 'main.tex')).toBe(true);
    expect(diagnosticMatchesFile('/workspace/sections/intro.tex', 'sections/intro.tex')).toBe(true);
    expect(diagnosticMatchesFile('intro.tex', 'sections/intro.tex')).toBe(true);

    expect(diagnosticMatchesFile('a/main.tex', 'b/main.tex')).toBe(false);
    expect(diagnosticMatchesFile('other.tex', 'main.tex')).toBe(false);
    expect(diagnosticMatchesFile(undefined, 'main.tex')).toBe(false);
  });

  test('maps matching diagnostics to document line [from, to] ranges and clamps out-of-bounds lines', () => {
    const doc = EditorState.create({
      doc: [
        '\\documentclass{article}',
        '\\begin{document}',
        'Hello \\badcmd',
        '\\end{document}',
      ].join('\n'),
    }).doc;

    const diags: WorkspaceDiagnostic[] = [
      {
        severity: 'error',
        message: 'Undefined control sequence',
        file: './sections/intro.tex',
        line: 3,
        source: 'pdflatex',
      },
      {
        severity: 'warning',
        message: 'Line too low',
        file: 'intro.tex',
        line: -4,
      },
      {
        severity: 'info',
        message: 'Line too high',
        file: '/tmp/build/sections/intro.tex',
        line: 999,
      },
      {
        severity: 'error',
        message: 'Wrong file diagnostic',
        file: 'other/intro.tex',
        line: 2,
      },
    ];

    const mapped = mapDiagnosticsToCodeMirror(diags, doc, 'sections/intro.tex');
    expect(mapped).toHaveLength(3);

    expect(mapped[0]).toEqual({
      from: doc.line(3).from,
      to: doc.line(3).to,
      severity: 'error',
      message: 'Undefined control sequence',
      source: 'pdflatex',
    });
    expect(mapped[1]).toEqual({
      from: doc.line(1).from,
      to: doc.line(1).to,
      severity: 'warning',
      message: 'Line too low',
    });
    expect(mapped[2]).toEqual({
      from: doc.line(4).from,
      to: doc.line(4).to,
      severity: 'info',
      message: 'Line too high',
    });
  });

  test('createLatexExtensions integrates workspace-bus diagnostics without throwing in EditorState', () => {
    publishDiagnostics([
      { severity: 'error', message: 'Missing $ inserted', file: 'main.tex', line: 2 },
    ]);
    const state = EditorState.create({
      doc: 'line 1\nline 2',
      extensions: createLatexExtensions({ projectId: 'proj-1', filePath: 'main.tex' }),
    });
    expect(state.doc.lines).toBe(2);
  });
});

describe('compile keymap shortcuts', () => {
  test('Mod-s and Mod-Enter trigger requestCompile() with preventDefault and high precedence', () => {
    const onBusCompile = vi.fn();
    const off = onCompileRequested(onBusCompile);

    const state = EditorState.create({
      doc: 'hello',
      extensions: createLatexExtensions({ projectId: 'proj-1', filePath: 'main.tex' }),
    });

    const bindings = state.facet(keymap).flat() as KeyBinding[];
    const modS = bindings.find((b) => b.key === 'Mod-s');
    const modEnter = bindings.find((b) => b.key === 'Mod-Enter');

    expect(modS).toBeDefined();
    expect(modS!.preventDefault).toBe(true);
    expect(modEnter).toBeDefined();
    expect(modEnter!.preventDefault).toBe(true);

    const dummyView = { state } as EditorView;
    expect(modS!.run!(dummyView)).toBe(true);
    expect(modEnter!.run!(dummyView)).toBe(true);
    expect(onBusCompile).toHaveBeenCalledTimes(2);

    // Also verify createLatexCompileKeymap with custom callback.
    const customSpy = vi.fn();
    const customBindings = createLatexCompileKeymap(customSpy);
    expect(customBindings.map((b) => b.key)).toEqual(['Mod-s', 'Mod-Enter']);
    expect(customBindings[0].run!(dummyView)).toBe(true);
    expect(customSpy).toHaveBeenCalledTimes(1);

    off();
    void pickedCompletion;
  });
});
