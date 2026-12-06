import { describe, expect, it } from 'vitest';
import { moved, numberAt, provisional, scan, styled, type Files, unmoved } from './numbers';

// The fixtures are small papers (an IEEE conference paper over three files, an article, amsart
// with theorems, a book with chapters, an appendix, subequations and subfigures, and an article
// with \numberwithin). `TRUTH` is what a real pdflatex run of each gave every label (its .aux,
// read the way `auxLabels` reads it): the numbers a build would show. `VARIANTS` are the same
// papers after an edit (a section or equation added, removed or moved); `LATER` is what the
// build after that edit gave. The test is that counting the edited text gives `LATER`, while the
// build in hand is still the one before the edit.

type Edit = [file: string, from: string, to: string];

const BASE: Record<string, Files> = {
  ieee: {
    'main.tex': `\\documentclass[conference]{IEEEtran}
\\usepackage{amsmath}
\\begin{document}
\\title{T}
\\author{A}
\\maketitle
\\input{sections/intro}
\\input{sections/method}
\\input{sections/results}
\\section{Conclusion}
\\label{sec:concl}
Done.
\\appendices
\\section{Proof}
\\label{app:proof}
\\begin{equation}
  y = 2x \\label{eq:app}
\\end{equation}
\\end{document}
`,
    'sections/intro.tex': `\\section{Introduction}
\\label{sec:intro}
See Section~\\ref{sec:method}.
`,
    'sections/method.tex': `\\section{Design}
\\label{sec:method}
\\subsection{Lossless parsing}
\\label{sub:lossless}
\\begin{align}
  a &= b, \\label{eq:commute} \\\\
  c &\\le d . \\label{eq:minimal}
\\end{align}
\\subsubsection{Fine}
\\label{subsub:fine}
\\subsection{Concurrent edits}
\\label{sub:conc}
\\begin{equation}
  e = mc^2 \\label{eq:emc}
\\end{equation}
`,
    'sections/results.tex': `\\section{Evaluation}
\\label{sec:results}
\\begin{table}[t]
  \\caption{Edits checked}
  \\label{tab:ablation}
  \\centering
  \\begin{tabular}{lr} a & 1 \\\\ \\end{tabular}
\\end{table}
\\begin{figure}[t]
  \\centering
  \\rule{0.8\\columnwidth}{2cm}
  \\caption{Latency.}
  \\label{fig:latency}
\\end{figure}
\\begin{table}[t]
  \\caption{Second}
  \\label{tab:second}
  \\begin{tabular}{lr} a & 1 \\\\ \\end{tabular}
\\end{table}
`,
  },
  article: {
    'main.tex': `\\documentclass[11pt]{article}
\\usepackage{amsmath}
\\begin{document}
\\section{Introduction}\\label{sec:intro}
Text.
\\section{Method}\\label{sec:method}
\\begin{equation}\\label{eq:latency}
  L = a + b
\\end{equation}
\\subsection{Setup}\\label{sub:setup}
\\subsubsection{Deep}\\label{subsub:deep}
\\paragraph{Para}\\label{par:p}
\\section*{Unnumbered}\\label{sec:star}
\\section{Results}\\label{sec:results}
\\begin{table}[h]
  \\centering
  \\begin{tabular}{lr} a & 1 \\\\ \\end{tabular}
  \\caption{Latency.}
  \\label{tab:latency}
\\end{table}
\\begin{equation}\\label{eq:two}
 x
\\end{equation}
\\begin{equation*}
 x \\label{eq:starred}
\\end{equation*}
\\begin{multline}\\label{eq:multi}
 a \\\\ b
\\end{multline}
\\begin{gather}
  a = b \\label{eq:g1}\\\\
  c = d \\nonumber \\\\
  e = f \\tag{T1} \\label{eq:g3}\\\\
  g = h \\label{eq:g4}
\\end{gather}
\\end{document}
`,
  },
  ams: {
    'main.tex': `\\documentclass{amsart}
\\usepackage{amsthm}
\\newtheorem{theorem}{Theorem}[section]
\\newtheorem{lemma}[theorem]{Lemma}
\\theoremstyle{definition}
\\newtheorem{definition}[theorem]{Definition}
\\newtheorem{remark}{Remark}
\\newtheorem*{note}{Note}
\\title{T}
\\author{A}
\\begin{document}
\\maketitle
\\input{sections/prelim}
\\input{sections/main-result}
\\end{document}
`,
    'sections/prelim.tex': `\\section{Preliminaries}\\label{sec:prelim}
\\begin{definition}\\label{def:splice}
A splice.
\\end{definition}
\\begin{remark}\\label{rem:one}
R.
\\end{remark}
\\begin{note}\\label{note:n}
N.
\\end{note}
`,
    'sections/main-result.tex': `\\section{Main result}\\label{sec:main}
\\begin{lemma}\\label{lem:commute}
Commute.
\\end{lemma}
\\begin{proof}
By \\ref{def:splice}.
\\end{proof}
\\begin{theorem}[Convergence]\\label{thm:main}
Any.
\\end{theorem}
\\begin{remark}\\label{rem:two}
R2.
\\end{remark}
`,
  },
  book: {
    'main.tex': `\\documentclass{book}
\\usepackage{amsmath,amsthm,subcaption,graphicx}
\\newtheorem{theorem}{Theorem}[chapter]
\\newtheorem{corollary}[theorem]{Corollary}
\\begin{document}
\\frontmatter
\\chapter{Preface}\\label{ch:pre}
\\mainmatter
\\part{First}
\\chapter{Start}\\label{ch:start}
\\section{One}\\label{sec:one}
\\begin{equation}\\label{eq:a}
 a
\\end{equation}
\\begin{subequations}\\label{eqs:sub}
\\begin{align}
 b &= 1 \\label{eq:b1}\\\\
 c &= 2 \\label{eq:b2}
\\end{align}
\\end{subequations}
\\begin{equation}\\label{eq:after}
 d
\\end{equation}
\\begin{theorem}\\label{thm:first}
T
\\end{theorem}
\\begin{corollary}\\label{cor:first}
C
\\end{corollary}
\\begin{figure}
  \\begin{subfigure}{.4\\textwidth}\\rule{1cm}{1cm}\\caption{Left}\\label{fig:left}\\end{subfigure}
  \\begin{subfigure}{.4\\textwidth}\\rule{1cm}{1cm}\\caption{Right}\\label{fig:right}\\end{subfigure}
  \\caption{Both}\\label{fig:both}
\\end{figure}
\\chapter{Next}\\label{ch:next}
\\section{Two}\\label{sec:two}
\\subsection{Sub}\\label{sub:sub}
\\begin{equation}\\label{eq:c}
 e
\\end{equation}
\\begin{theorem}\\label{thm:second}
T
\\end{theorem}
\\begin{table}
  \\caption{T1}\\label{tab:one}
\\end{table}
\\appendix
\\chapter{Extra}\\label{ch:extra}
\\section{Detail}\\label{sec:detail}
\\begin{equation}\\label{eq:app}
 f
\\end{equation}
\\backmatter
\\chapter{Afterword}\\label{ch:after}
\\end{document}
`,
  },
  within: {
    'main.tex': `\\documentclass{article}
\\usepackage{amsmath,amsthm}
\\numberwithin{equation}{section}
\\newtheorem{lemma}{Lemma}[subsection]
\\begin{document}
\\section{A}\\label{sec:a}
\\begin{equation}\\label{eq:1}
 a
\\end{equation}
\\subsection{B}\\label{sub:b}
\\begin{lemma}\\label{lem:1}
L
\\end{lemma}
\\begin{lemma}\\label{lem:2}
L
\\end{lemma}
\\setcounter{equation}{10}
\\begin{equation}\\label{eq:11}
 a
\\end{equation}
\\section{C}\\label{sec:c}
\\appendix
\\section{D}\\label{sec:d}
\\begin{equation}\\label{eq:d}
 a
\\end{equation}
\\subsection{E}\\label{sub:e}
\\begin{lemma}\\label{lem:3}
L
\\end{lemma}
\\end{document}
`,
  },
};

const TRUTH: Record<string, Record<string, string>> = {
  ieee: {
    'tab:ablation': 'I',
    'fig:latency': '1',
    'sec:intro': 'I',
    'sec:method': 'II',
    'sub:lossless': 'II-A',
    'eq:commute': '1',
    'eq:minimal': '2',
    'subsub:fine': 'II-A1',
    'sub:conc': 'II-B',
    'eq:emc': '3',
    'sec:results': 'III',
    'sec:concl': 'IV',
    'app:proof': 'A',
    'eq:app': '4',
    'tab:second': 'II',
  },
  article: {
    'sec:intro': '1',
    'sec:method': '2',
    'eq:latency': '1',
    'sub:setup': '2.1',
    'subsub:deep': '2.1.1',
    'par:p': '2.1.1',
    'sec:star': '2.1.1',
    'sec:results': '3',
    'tab:latency': '1',
    'eq:two': '2',
    'eq:starred': '3',
    'eq:multi': '3',
    'eq:g1': '4',
    'eq:g3': 'T1',
    'eq:g4': '5',
  },
  ams: {
    'sec:prelim': '1',
    'def:splice': '1.1',
    'rem:one': '1',
    'note:n': '1',
    'sec:main': '2',
    'lem:commute': '2.1',
    'thm:main': '2.2',
    'rem:two': '2',
  },
  book: {
    'ch:pre': '',
    'ch:start': '1',
    'sec:one': '1.1',
    'eq:a': '1.1',
    'eqs:sub': '1.2',
    'eq:b1': '1.2a',
    'eq:b2': '1.2b',
    'eq:after': '1.3',
    'thm:first': '1.1',
    'cor:first': '1.2',
    'fig:left': '1.1a',
    'fig:right': '1.1b',
    'fig:both': '1.1',
    'ch:next': '2',
    'sec:two': '2.1',
    'sub:sub': '2.1.1',
    'eq:c': '2.1',
    'thm:second': '2.1',
    'tab:one': '2.1',
    'ch:extra': 'A',
    'sec:detail': 'A.1',
    'eq:app': 'A.1',
    'ch:after': 'A.1',
  },
  within: {
    'sec:a': '1',
    'eq:1': '1.1',
    'sub:b': '1.1',
    'lem:1': '1.1.1',
    'lem:2': '1.1.2',
    'eq:11': '1.11',
    'sec:c': '2',
    'sec:d': 'A',
    'eq:d': 'A.1',
    'sub:e': 'A.1',
    'lem:3': 'A.1.1',
  },
};

const VARIANTS: Record<string, { base: string; edits: Edit[]; later: Record<string, string> }> = {
  'ieee+section': {
    base: 'ieee',
    edits: [
      [
        'sections/intro.tex',
        '\\section{Introduction}',
        '\\section{Motivation}\\label{sec:mot}\n\\section{Introduction}',
      ],
    ],
    later: {
      'tab:ablation': 'I',
      'fig:latency': '1',
      'sec:mot': 'I',
      'sec:intro': 'II',
      'sec:method': 'III',
      'sub:lossless': 'III-A',
      'eq:commute': '1',
      'eq:minimal': '2',
      'subsub:fine': 'III-A1',
      'sub:conc': 'III-B',
      'eq:emc': '3',
      'sec:results': 'IV',
      'sec:concl': 'V',
      'app:proof': 'A',
      'eq:app': '4',
      'tab:second': 'II',
    },
  },
  'ieee+equation': {
    base: 'ieee',
    edits: [
      [
        'sections/method.tex',
        '\\subsection{Lossless parsing}',
        '\\begin{equation}\\label{eq:new} z \\end{equation}\n\\subsection{Lossless parsing}',
      ],
    ],
    later: {
      'tab:ablation': 'I',
      'fig:latency': '1',
      'sec:intro': 'I',
      'sec:method': 'II',
      'eq:new': '1',
      'sub:lossless': 'II-A',
      'eq:commute': '2',
      'eq:minimal': '3',
      'subsub:fine': 'II-A1',
      'sub:conc': 'II-B',
      'eq:emc': '4',
      'sec:results': 'III',
      'sec:concl': 'IV',
      'app:proof': 'A',
      'eq:app': '5',
      'tab:second': 'II',
    },
  },
  'ieee-section': {
    base: 'ieee',
    edits: [['sections/method.tex', '\\subsection{Concurrent edits}\n\\label{sub:conc}\n', '']],
    later: {
      'tab:ablation': 'I',
      'fig:latency': '1',
      'sec:intro': 'I',
      'sec:method': 'II',
      'sub:lossless': 'II-A',
      'eq:commute': '1',
      'eq:minimal': '2',
      'subsub:fine': 'II-A1',
      'eq:emc': '3',
      'sec:results': 'III',
      'sec:concl': 'IV',
      'app:proof': 'A',
      'eq:app': '4',
      'tab:second': 'II',
    },
  },
  'ieee-equation': {
    base: 'ieee',
    edits: [
      [
        'sections/method.tex',
        '\\begin{equation}\n  e = mc^2 \\label{eq:emc}\n\\end{equation}\n',
        '',
      ],
    ],
    later: {
      'tab:ablation': 'I',
      'fig:latency': '1',
      'sec:intro': 'I',
      'sec:method': 'II',
      'sub:lossless': 'II-A',
      'eq:commute': '1',
      'eq:minimal': '2',
      'subsub:fine': 'II-A1',
      'sub:conc': 'II-B',
      'sec:results': 'III',
      'sec:concl': 'IV',
      'app:proof': 'A',
      'eq:app': '3',
      'tab:second': 'II',
    },
  },
  'ieee-row': {
    base: 'ieee',
    edits: [['sections/method.tex', '  a &= b, \\label{eq:commute} \\\\\n', '']],
    later: {
      'tab:ablation': 'I',
      'fig:latency': '1',
      'sec:intro': 'I',
      'sec:method': 'II',
      'sub:lossless': 'II-A',
      'eq:minimal': '1',
      'subsub:fine': 'II-A1',
      'sub:conc': 'II-B',
      'eq:emc': '2',
      'sec:results': 'III',
      'sec:concl': 'IV',
      'app:proof': 'A',
      'eq:app': '3',
      'tab:second': 'II',
    },
  },
  'ieee-reorder': {
    base: 'ieee',
    edits: [
      [
        'main.tex',
        '\\input{sections/method}\n\\input{sections/results}',
        '\\input{sections/results}\n\\input{sections/method}',
      ],
    ],
    later: {
      'tab:ablation': 'I',
      'fig:latency': '1',
      'sec:intro': 'I',
      'sec:results': 'II',
      'sec:method': 'III',
      'sub:lossless': 'III-A',
      'eq:commute': '1',
      'eq:minimal': '2',
      'subsub:fine': 'III-A1',
      'sub:conc': 'III-B',
      'eq:emc': '3',
      'sec:concl': 'IV',
      'app:proof': 'A',
      'eq:app': '4',
      'tab:second': 'II',
    },
  },
  'ieee+table': {
    base: 'ieee',
    edits: [
      [
        'sections/results.tex',
        '\\begin{figure}[t]',
        '\\begin{table}[t]\\caption{New}\\label{tab:new}\\begin{tabular}{l}a\\end{tabular}\\end{table}\n\\begin{figure}[t]',
      ],
    ],
    later: {
      'tab:ablation': 'I',
      'tab:new': 'II',
      'sec:intro': 'I',
      'sec:method': 'II',
      'sub:lossless': 'II-A',
      'eq:commute': '1',
      'eq:minimal': '2',
      'subsub:fine': 'II-A1',
      'sub:conc': 'II-B',
      'eq:emc': '3',
      'sec:results': 'III',
      'sec:concl': 'IV',
      'app:proof': 'A',
      'eq:app': '4',
      'fig:latency': '1',
      'tab:second': 'III',
    },
  },
  'article+section': {
    base: 'article',
    edits: [
      ['main.tex', '\\section{Method}', '\\section{Related}\\label{sec:rel}\n\\section{Method}'],
    ],
    later: {
      'sec:intro': '1',
      'sec:rel': '2',
      'sec:method': '3',
      'eq:latency': '1',
      'sub:setup': '3.1',
      'subsub:deep': '3.1.1',
      'par:p': '3.1.1',
      'sec:star': '3.1.1',
      'sec:results': '4',
      'tab:latency': '1',
      'eq:two': '2',
      'eq:starred': '4',
      'eq:multi': '3',
      'eq:g1': '4',
      'eq:g3': 'T1',
      'eq:g4': '5',
    },
  },
  'article-section': {
    base: 'article',
    edits: [['main.tex', '\\section{Method}\\label{sec:method}\n', '']],
    later: {
      'sec:intro': '1',
      'eq:latency': '1',
      'sub:setup': '1.1',
      'subsub:deep': '1.1.1',
      'par:p': '1.1.1',
      'sec:star': '1.1.1',
      'sec:results': '2',
      'tab:latency': '1',
      'eq:two': '2',
      'eq:starred': '2',
      'eq:multi': '3',
      'eq:g1': '4',
      'eq:g3': 'T1',
      'eq:g4': '5',
    },
  },
  'article-reorder': {
    base: 'article',
    edits: [
      [
        'main.tex',
        '\\section{Method}\\label{sec:method}\n\\begin{equation}\\label{eq:latency}\n  L = a + b\n\\end{equation}\n',
        '',
      ],
      [
        'main.tex',
        '\\section{Introduction}',
        '\\section{Method}\\label{sec:method}\n\\begin{equation}\\label{eq:latency}\n  L = a + b\n\\end{equation}\n\\section{Introduction}',
      ],
    ],
    later: {
      'sec:method': '1',
      'eq:latency': '1',
      'sec:intro': '2',
      'sub:setup': '2.1',
      'subsub:deep': '2.1.1',
      'par:p': '2.1.1',
      'sec:star': '2.1.1',
      'sec:results': '3',
      'tab:latency': '1',
      'eq:two': '2',
      'eq:starred': '3',
      'eq:multi': '3',
      'eq:g1': '4',
      'eq:g3': 'T1',
      'eq:g4': '5',
    },
  },
  'article+starred': {
    base: 'article',
    edits: [
      [
        'main.tex',
        '\\section{Results}\\label{sec:results}',
        '\\section*{Aside}\\label{sec:aside}\n\\section{Results}\\label{sec:results}',
      ],
    ],
    later: {
      'sec:intro': '1',
      'sec:method': '2',
      'eq:latency': '1',
      'sub:setup': '2.1',
      'subsub:deep': '2.1.1',
      'par:p': '2.1.1',
      'sec:star': '2.1.1',
      'sec:aside': '2.1.1',
      'sec:results': '3',
      'tab:latency': '1',
      'eq:two': '2',
      'eq:starred': '3',
      'eq:multi': '3',
      'eq:g1': '4',
      'eq:g3': 'T1',
      'eq:g4': '5',
    },
  },
  'ams+theorem': {
    base: 'ams',
    edits: [
      [
        'sections/main-result.tex',
        '\\begin{lemma}',
        '\\begin{theorem}\\label{thm:new}N\\end{theorem}\n\\begin{lemma}',
      ],
    ],
    later: {
      'sec:prelim': '1',
      'def:splice': '1.1',
      'rem:one': '1',
      'note:n': '1',
      'sec:main': '2',
      'thm:new': '2.1',
      'lem:commute': '2.2',
      'thm:main': '2.3',
      'rem:two': '2',
    },
  },
  'ams-section': {
    base: 'ams',
    edits: [['sections/prelim.tex', '\\section{Preliminaries}\\label{sec:prelim}', '']],
    later: {
      'def:splice': '0.1',
      'rem:one': '1',
      'note:n': '',
      'sec:main': '1',
      'lem:commute': '1.1',
      'thm:main': '1.2',
      'rem:two': '2',
    },
  },
  'book+chapter': {
    base: 'book',
    edits: [
      [
        'main.tex',
        '\\chapter{Next}',
        '\\chapter{Inserted}\\label{ch:ins}\n\\begin{equation}\\label{eq:ins}x\\end{equation}\n\\chapter{Next}',
      ],
    ],
    later: {
      'ch:pre': '',
      'ch:start': '1',
      'sec:one': '1.1',
      'eq:a': '1.1',
      'eqs:sub': '1.2',
      'eq:b1': '1.2a',
      'eq:b2': '1.2b',
      'eq:after': '1.3',
      'thm:first': '1.1',
      'cor:first': '1.2',
      'fig:left': '1.1a',
      'fig:right': '1.1b',
      'fig:both': '1.1',
      'ch:ins': '2',
      'eq:ins': '2.1',
      'ch:next': '3',
      'sec:two': '3.1',
      'sub:sub': '3.1.1',
      'eq:c': '3.1',
      'thm:second': '3.1',
      'tab:one': '3.1',
      'ch:extra': 'A',
      'sec:detail': 'A.1',
      'eq:app': 'A.1',
      'ch:after': 'A.1',
    },
  },
  'book-equation': {
    base: 'book',
    edits: [['main.tex', '\\begin{equation}\\label{eq:a}\n a\n\\end{equation}\n', '']],
    later: {
      'ch:pre': '',
      'ch:start': '1',
      'sec:one': '1.1',
      'eqs:sub': '1.1',
      'eq:b1': '1.1a',
      'eq:b2': '1.1b',
      'eq:after': '1.2',
      'thm:first': '1.1',
      'cor:first': '1.2',
      'fig:left': '1.1a',
      'fig:right': '1.1b',
      'fig:both': '1.1',
      'ch:next': '2',
      'sec:two': '2.1',
      'sub:sub': '2.1.1',
      'eq:c': '2.1',
      'thm:second': '2.1',
      'tab:one': '2.1',
      'ch:extra': 'A',
      'sec:detail': 'A.1',
      'eq:app': 'A.1',
      'ch:after': 'A.1',
    },
  },
  'book-subeq-row': {
    base: 'book',
    edits: [['main.tex', ' b &= 1 \\label{eq:b1}\\\\\n', '']],
    later: {
      'ch:pre': '',
      'ch:start': '1',
      'sec:one': '1.1',
      'eq:a': '1.1',
      'eqs:sub': '1.2',
      'eq:b2': '1.2a',
      'eq:after': '1.3',
      'thm:first': '1.1',
      'cor:first': '1.2',
      'fig:left': '1.1a',
      'fig:right': '1.1b',
      'fig:both': '1.1',
      'ch:next': '2',
      'sec:two': '2.1',
      'sub:sub': '2.1.1',
      'eq:c': '2.1',
      'thm:second': '2.1',
      'tab:one': '2.1',
      'ch:extra': 'A',
      'sec:detail': 'A.1',
      'eq:app': 'A.1',
      'ch:after': 'A.1',
    },
  },
  'within+section': {
    base: 'within',
    edits: [['main.tex', '\\section{A}', '\\section{Z}\\label{sec:z}\n\\section{A}']],
    later: {
      'sec:z': '1',
      'sec:a': '2',
      'eq:1': '2.1',
      'sub:b': '2.1',
      'lem:1': '2.1.1',
      'lem:2': '2.1.2',
      'eq:11': '2.11',
      'sec:c': '3',
      'sec:d': 'A',
      'eq:d': 'A.1',
      'sub:e': 'A.1',
      'lem:3': 'A.1.1',
    },
  },
  'within-lemma': {
    base: 'within',
    edits: [['main.tex', '\\begin{lemma}\\label{lem:1}\nL\n\\end{lemma}\n', '']],
    later: {
      'sec:a': '1',
      'eq:1': '1.1',
      'sub:b': '1.1',
      'lem:2': '1.1.1',
      'eq:11': '1.11',
      'sec:c': '2',
      'sec:d': 'A',
      'eq:d': 'A.1',
      'sub:e': 'A.1',
      'lem:3': 'A.1.1',
    },
  },
};

const built = (labels: Record<string, string>) =>
  Object.fromEntries(Object.entries(labels).map(([k, number]) => [k, { number }]));
const edited = (name: string): Files => {
  const v = VARIANTS[name];
  const files = { ...BASE[v.base] };
  for (const [file, from, to] of v.edits) {
    expect(files[file], `${name}: ${from}`).toContain(from);
    files[file] = files[file].replace(from, to);
  }
  return files;
};

describe('the numbers of a paper that has just been built', () => {
  for (const name of Object.keys(BASE))
    it(`${name}: counting the text gives the build's numbers, with no build in hand`, () => {
      expect(provisional(BASE[name], 'main.tex').labels).toEqual(TRUTH[name]);
    });
});

describe('provisional numbers after an edit equal the next build', () => {
  for (const [name, v] of Object.entries(VARIANTS))
    it(`${name}: while the build in hand is the one before the edit`, () => {
      const got = provisional(edited(name), 'main.tex', built(TRUTH[v.base]));
      expect(got.labels).toEqual(v.later);
    });
  it('is a real change: every variant differs from the build it follows', () => {
    for (const [name, v] of Object.entries(VARIANTS))
      expect(v.later, name).not.toEqual(TRUTH[v.base]);
  });
});

describe('the style of numbering comes from the build when the class does not say', () => {
  const ieee = Object.fromEntries(
    Object.entries(BASE.ieee).map(([k, t]) => [k, t.replace('{IEEEtran}', '{mysociety}')]),
  );
  it('a class the page does not know counts like an article', () => {
    expect(provisional(ieee, 'main.tex').labels['sec:method']).toBe('2');
  });
  it('and like IEEE once the build has shown Roman numbers', () => {
    expect(provisional(ieee, 'main.tex', built(TRUTH.ieee)).labels).toEqual(TRUTH.ieee);
  });
  it('an edit after that is counted in the same style', () => {
    const later = edited('ieee+section');
    for (const k of Object.keys(later)) later[k] = later[k].replace('{IEEEtran}', '{mysociety}');
    const got = provisional(later, 'main.tex', built(TRUTH.ieee));
    expect(got.labels).toEqual(VARIANTS['ieee+section'].later);
  });
});

describe('items', () => {
  it('gives each heading its number by where it stands, and a starred one none', () => {
    const files = edited('article+starred');
    const numbered = provisional(files, 'main.tex');
    const at = (text: string) => files['main.tex'].indexOf(text);
    expect(numberAt(numbered, 'main.tex', at('\\section{Method}'))).toBe('2');
    expect(numberAt(numbered, 'main.tex', at('\\section*{Aside}'))).toBeNull();
    expect(numberAt(numbered, 'main.tex', at('\\section{Results}'))).toBe('3');
    expect(numberAt(numbered, 'main.tex', at('\\subsection{Setup}'))).toBe('2.1');
  });
  it('follows \\input to the file it names, in place', () => {
    const { events } = scan(BASE.ieee, 'main.tex');
    const files = events.filter((e) => e.t === 'head').map((e) => e.file);
    expect(files.slice(0, 3)).toEqual([
      'sections/intro.tex',
      'sections/method.tex',
      'sections/method.tex',
    ]);
  });
  it('numbers a heading typed since the build by counting on', () => {
    const files = {
      'main.tex':
        '\\documentclass{article}\\begin{document}\\section{A}\\section{B}\\subsection{C}\\end{document}',
    };
    const got = provisional(files, 'main.tex', { 'sec:a': { number: '1' } });
    expect(got.items.map((i) => i.number)).toEqual(['1', '2', '2.1']);
  });
});

describe('input that is not a paper', () => {
  it('a missing root, an include loop and an unclosed environment do not throw', () => {
    expect(provisional({}, 'main.tex').items).toEqual([]);
    const loop = { 'main.tex': '\\section{A}\\input{main}\\begin{align} a \\\\ b' };
    expect(provisional(loop, 'main.tex').items.length).toBeGreaterThan(0);
  });
  it('ignores commands in comments and verbatim text, and a row break before a letter', () => {
    const files = {
      'main.tex':
        '\\documentclass{article}\n% \\section{no}\n\\begin{verbatim}\\section{no}\\end{verbatim}\n\\begin{align}a\\\\section\\end{align}\\section{yes}\\label{k}',
    };
    const got = provisional(files, 'main.tex');
    expect(got.labels).toEqual({ k: '1' });
  });
});

describe('what real papers do', () => {
  it('counts a supplement that prefixes its numbers, and a teaser figure', () => {
    const files = {
      'main.tex': [
        '\\documentclass{acmart}\\begin{document}',
        '\\begin{teaserfigure}\\caption{T}\\label{fig:t}\\end{teaserfigure}',
        '\\section{A}\\begin{equation}\\label{eq:a}x\\end{equation}',
        '\\renewcommand{\\theequation}{S\\arabic{equation}}',
        '\\renewcommand{\\thefigure}{S\\arabic{figure}}',
        '\\begin{figure}\\caption{F}\\label{fig:f}\\end{figure}',
        '\\begin{equation}\\label{eq:b}x\\end{equation}',
      ].join('\n'),
    };
    expect(provisional(files, 'main.tex').labels).toEqual({
      'fig:t': '1',
      'eq:a': '1',
      'fig:f': 'S2',
      'eq:b': 'S2',
    });
  });
});

describe('styled', () => {
  it('prints counters the way LaTeX does', () => {
    expect(styled(4, 'Roman')).toBe('IV');
    expect(styled(14, 'roman')).toBe('xiv');
    expect(styled(2, 'Alpha')).toBe('B');
    expect(styled(0, 'Alpha')).toBe('');
    expect(styled(0, 'arabic')).toBe('0');
  });
});

describe('an edit that changes nothing that counts is not counted again (G1-F23)', () => {
  // A small generator, the same every run.
  const rng = (seed: number) => {
    let s = seed >>> 0;
    const int = (n: number) => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return Math.floor((s / 2 ** 32) * n);
    };
    return { int, pick: <T>(xs: readonly T[]) => xs[int(xs.length)]! };
  };
  const PAPER = [
    '\\documentclass{article}',
    '\\usepackage{amsmath}',
    '\\newtheorem{thm}{Theorem}[section]',
    '\\newtheorem{lem}[thm]{Lemma}',
    '\\numberwithin{equation}{section}',
    '\\begin{document}',
    '\\begin{abstract}',
    'An abstract of plain words, and more of them.',
    '\\end{abstract}',
    '\\section{Introduction}\\label{sec:intro}',
    'Words of the first paragraph, see \\ref{eq:a} and \\cite{k}. % a note \\label{no}',
    '',
    '\\begin{equation}',
    '  a = b \\label{eq:a}',
    '\\end{equation}',
    'More words \\emph{here} and there.',
    '\\begin{align}',
    '  x &= y \\label{eq:x} \\\\',
    '  z &= w \\nonumber \\\\',
    '  u &= v \\tag{T}',
    '\\end{align}',
    '\\subsection*{Aside}',
    '\\begin{thm}\\label{thm:one}',
    'A statement in words.',
    '\\end{thm}',
    '\\begin{verbatim}',
    '\\section{Not one} \\label{verb}',
    '\\end{verbatim}',
    '\\section{Method}',
    '\\begin{figure}\\caption{A caption of words}\\label{fig:a}\\end{figure}',
    '\\begin{align}',
    '  p &= q \\\\',
    '',
    '\\end{align}',
    '\\setcounter{section}{7}',
    '\\appendix',
    '\\section{Proofs}\\label{app}',
    'Last words.',
    '\\end{document}',
    '',
  ].join('\n');
  const PLAIN = ['a', 'q', ' ', 'word ', '\n', '\n\n', '*', '@', '1', '-', 'x y', '.', '&', '='];
  const ANY = [
    ...PLAIN,
    '\\',
    '{',
    '}',
    '%',
    '[',
    ']',
    '\\\\',
    '\\label{new}',
    '\\section{New}',
    '\\end{align}',
    '\\begin{equation}',
    '\\nonumber',
    '\\tag{9}',
    '$',
  ];
  const count = (text: string) => provisional({ 'main.tex': text }, 'main.tex');

  it('says so only where a count of the new text gives the same numbers at the moved places', () => {
    let kept = 0;
    let counted = 0;
    for (let seed = 0; seed < 400; seed++) {
      const r = rng(seed);
      let text = PAPER;
      let numbered = count(text);
      for (let step = 0; step < 40; step++) {
        const at = r.int(text.length + 1);
        const del = Math.min(text.length - at, r.int(3) ? 0 : 1 + r.int(4));
        const ins = r.int(5) === 0 ? '' : r.int(6) ? r.pick(PLAIN) : r.pick(ANY);
        const next = text.slice(0, at) + ins + text.slice(at + del);
        // Told at most what is so about where the edit is, or nothing.
        const known = r.int(4)
          ? {
              same: Math.max(0, at - r.int(3)),
              tail: Math.max(0, text.length - at - del - r.int(3)),
            }
          : undefined;
        const edit = unmoved(numbered, text, next, known);
        const truth = count(next);
        if (edit) {
          kept++;
          expect(
            moved(numbered, edit),
            `seed ${seed} step ${step}: ${JSON.stringify(next)}`,
          ).toEqual(truth);
          // Carried on, not counted: the next edit is judged from what was carried.
          numbered = moved(numbered, edit);
        } else {
          counted++;
          numbered = truth;
        }
        text = next;
      }
    }
    // Both happen often: the test is of something.
    expect(kept).toBeGreaterThan(2000);
    expect(counted).toBeGreaterThan(2000);
  }, 60_000);

  it('a word typed in a paragraph, anywhere in a long paper, is never counted again', () => {
    const paras = Array.from(
      { length: 600 },
      (_, i) => `Paragraph ${i} has words, a reference \\ref{sec:${i}} and \\emph{more} words.\n`,
    );
    const long =
      '\\documentclass{article}\n\\begin{document}\n\\begin{abstract}\nThe abstract of the paper.\n\\end{abstract}\n' +
      paras.map((p, i) => (i % 5 ? p : `\\section{Part ${i}}\\label{sec:${i}}\n${p}`)).join('\n') +
      '\\end{document}\n';
    let numbered = count(long);
    let text = long;
    for (const marker of [
      'abstract of',
      'Paragraph 3 has',
      'Paragraph 300 has',
      'Paragraph 599 has',
    ]) {
      let at = text.indexOf(marker) + 4;
      for (const key of 'quickly ') {
        const next = text.slice(0, at) + key + text.slice(at);
        const edit = unmoved(numbered, text, next, { same: at - 1, tail: text.length - at - 1 });
        expect(edit, marker).not.toBeNull();
        numbered = moved(numbered, edit!);
        text = next;
        at++;
      }
    }
    expect(numbered).toEqual(count(text));
  });
});
