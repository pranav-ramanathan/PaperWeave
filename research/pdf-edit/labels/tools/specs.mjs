const R = String.raw;
// helpers: each returns entries for a list of click descriptors
// click descriptor: string (find, center) | {find,at,dx,nth} | {item,at,dx}
const mk = (kind) => (file, src, page, clicks) => clicks.map(c => ({ kind, file, src, page, ...(typeof c === 'string' ? { find: c } : c) }));
const prose = mk('prose'), im = mk('math-inline'), dm = mk('math-display'), cite = mk('cite'), ref = mk('ref'), head = mk('heading'), cap = mk('caption');
const refuse = (page, c, why) => ({ page, why, ...(typeof c === 'string' ? { find: c } : c) });
const specs = {};

// ---------------- article-basic ----------------
{
  const f = 'main.tex';
  specs['article-basic'] = [
    ...prose(f, R`We measure how long concurrent edits take to converge in a shared document.`, 1, ['concurrent edits', 'converge in a shared']),
    ...prose(f, R`Latency stays below 40~ms for 95\% of edits, and \emph{no acknowledged edit is lost}.`, 1, ['Latency stays below', 'knowledged edit is lost']),
    ...prose(f, R`Collaborative editors must merge concurrent changes without losing work~\cite{shapiro2011}.`, 1, ['Collaborative editors must', 'without losing work']),
    ...prose(f, R`Earlier systems used a central transform server; later ones use replicated data
types \cite{nicolaescu2016,shapiro2011}.`, 1, ['central transform server', 'replicated data']),
    ...prose(f, R`We call our prototype \method{} and describe it in Section~\ref{sec:method}.`, 1, ['and describe it in']),
    ...prose(f, R`Each replica holds a sequence $s = (c_1, \dots, c_n)$ of characters.`, 1, [{ find: ') of characters.', at: 'end' }]),
    ...prose(f, R`Equation~\eqref{eq:latency} ignores client rendering, which we measure separately.`, 1, ['ignores client rendering']),
    ...prose(f, R`Latency grows with the number of writers but stays under our 40~ms target.`, 2, ['grows with the number']),
    ...im(f, R`$s = (c_1, \dots, c_n)$`, 1, [{ find: '= (', dx: 0 }]),
    ...im(f, R`$(p, \delta)$`, 1, ['p, δ']),
    ...im(f, R`$\delta$`, 1, [{ find: 'δ the inserted', at: 'start' }]),
    ...im(f, R`$p$`, 1, [{ find: 'p is a position', at: 'start' }]),
    ...dm(f, R`\begin{equation}
  \label{eq:latency}
  L = t_{\text{persist}} + t_{\text{ack}} + t_{\text{broadcast}} .
\end{equation}`, 1, [{ item: 61 }, { item: 68 }, { item: 76 }]),
    ...cite(f, R`\cite{shapiro2011}`, 1, [{ find: "work [2]", at: "end", dx: -2 }]),
    ...cite(f, R`\cite{nicolaescu2016,shapiro2011}`, 1, [{ find: 'types [1, 2]', at: 'end', dx: -2 }, { find: 'types [1, 2]', at: 'end', dx: -9 }]),
    ...ref(f, R`\ref{sec:method}`, 1, [{ find: 'describe it in Section 2', at: 'end', dx: -1.5 }]),
    ...ref(f, R`\ref{sec:results}`, 1, [{ find: 'described in Section 3', at: 'end', dx: -3 }]),
    ...ref(f, R`\eqref{eq:latency}`, 1, [{ find: 'Equation (1)', at: 'end', dx: -4 }]),
    ...ref(f, R`\ref{tab:latency}`, 2, [{ find: 'Table 1', nth: 0, at: 'end', dx: -2 }]),
    ...head(f, R`\section{Introduction}`, 1, [{ item: 15 }]),
    ...head(f, R`\section{Method}`, 1, [{ item: 39 }]),
    ...cap(f, R`\caption{Merge latency by number of concurrent writers.}`, 2, ['Merge latency by number', 'concurrent writers.']),
  ];
  specs['article-basic#refuse'] = [
    refuse(1, { item: 86 }, 'page number'),
    refuse(1, { item: 79 }, 'generated equation number (1)'),
    refuse(1, { item: 13 }, 'generated section number'),
    refuse(2, { item: 22 }, 'generated References heading'),
    refuse(2, 'Conflict-free replicated data types', 'bibliography entry (generated from refs.bib)'),
  ];
}

// ---------------- ams-multifile ----------------
{
  const m = 'main.tex', pr = 'sections/prelim.tex', mr = 'sections/main-result.tex';
  specs['ams-multifile'] = [
    ...prose(m, R`We prove that any two replicas applying the same set of splices reach the same
sequence, regardless of delivery order.`, 1, ['regardless of delivery order']),
    ...prose(pr, R`Throughout, $\Seq$ denotes the set of finite sequences over a fixed alphabet,
and $\len(s)$ is the length of $s \in \Seq$.`, 1, ['denotes the set of finite']),
    ...prose(pr, R`A \emph{splice} is a triple $(i, d, t)$ with $0 \le i \le \len(s)$, a deletion
count $d \ge 0$ and inserted text $t \in \Seq$.`, 1, ['0 and inserted text']),
    ...prose(pr, R`We follow the notation of \textcite{shapiro2011}; see also \cite[Section~2]{shapiro2011}.`, 1, ['We follow the notation of']),
    ...prose(pr, R`Two splices \emph{commute} when applying them in either order gives the same result.`, 1, ['when applying them in either']),
    ...prose(mr, R`Splices with disjoint ranges commute.`, 1, ['with disjoint ranges']),
    ...prose(mr, R`Let $(i_1, d_1, t_1)$ and $(i_2, d_2, t_2)$ be splices with $i_1 + d_1 \le i_2$.`, 1, ['be splices with']),
    ...prose(mr, R`The same text results in either order.`, 1, ['results in either order']),
    ...prose(mr, R`Any two replicas that have applied the same set of splices hold the same sequence.`, 1, ['Any two replicas that', 'hold the same sequence']),
    ...prose(mr, R`By Lemma~\ref{lem:commute} and induction on the number of splices; overlapping
ranges are resolved by the tie-break of Definition~\ref{def:splice}.`, 1, ['and induction on the number', 'are resolved by the tie-break']),
    ...im(pr, R`$\Seq$`, 1, [{ find: 'S denotes', at: 'start' }]),
    ...im(pr, R`$\len(s)$`, 1, [{ find: 'len(s)', nth: 0 }]),
    ...im(pr, R`$(i, d, t)$`, 1, ['i, d, t']),
    ...im(pr, R`$d \ge 0$`, 1, [{ item: 43 }]),
    ...im(mr, R`$(i_2, d_2, t_2)$`, 1, [{ item: 74 }]),
    ...dm(mr, R`\[
  i_2' = i_2 + \len(t_1) - d_1 .
\]`, 1, [{ item: 108 }, { find: '+ len(' }, { item: 104 }]),
    ...cite(pr, R`\textcite{shapiro2011}`, 1, [{ find: 'of Shapiro et al.', at: 'end', dx: -25 }, { find: 'et al. [1]', at: 'end', dx: -3 }]),
    ...cite(pr, R`\cite[Section~2]{shapiro2011}`, 1, [{ find: '[1, Section 2]' }]),
    ...ref(mr, R`\ref{lem:commute}`, 1, [{ find: '2.1 and induction', at: 'start', dx: 2 }, { find: '2.1 and induction', at: 'start', dx: 6 }]),
    ...ref(mr, R`\ref{def:splice}`, 1, [{ find: 'tie-break of Definition 1.1', at: 'end', dx: -3 }]),
    ...head(pr, R`\section{Preliminaries}`, 1, [{ item: 8 }]),
    ...head(mr, R`\section{Main result}`, 1, [{ item: 59 }]),
  ];
  specs['ams-multifile#refuse'] = [
    refuse(1, { item: 6 }, 'generated section number'),
    refuse(1, { item: 22 }, 'generated "Definition 1.1." theorem label'),
    refuse(1, { item: 139 }, 'generated References heading'),
    refuse(1, { item: 142 }, 'bibliography entry'),
  ];
}

// ---------------- ieee-multifile ----------------
{
  const I = 'sections/intro.tex', M = 'sections/method.tex', Rs = 'sections/results.tex', m = 'main.tex';
  const hour = (d) => ({ find: 'an hour [1]', at: 'end', dx: d });
  specs['ieee-multifile'] = [
    ...prose(m, R`Visual editors for structured source usually rewrite the whole file on save.`, 1, ['the whole file on save']),
    ...prose(m, R`We describe \sys, which edits only the bytes an author touched, and we show that
it preserves \emph{every} untouched byte across \num{10000} generated edits.`, 1, ['bytes an author touched']),
    ...prose(m, R`We showed that a derived visual view can coexist with an
authoritative source buffer.`, 1, ['We showed that a derived']),
    ...prose(I, R`Authors of technical papers move between a visual view and the source many times
an hour~\cite{knuth1984}.`, 1, ['Authors of technical papers']),
    ...prose(I, R`When the visual view owns the document, the source that
comes back is often reformatted: comments move, macros expand, and whitespace
changes.`, 1, ['view owns the document']),
    ...prose(I, R`Reviewers then see a diff that hides the real change.`, 1, ['hides the real change']),
    ...prose(I, R`\sys takes the opposite approach.`, 1, ['takes the opposite approach']),
    ...prose(I, R`An edit in the visual view becomes
a splice of a few characters, \eg replacing one word.`, 1, ['replacing one word']),
    ...prose(M, R`The parser assigns every character of a file to exactly one node.`, 1, ['assigns every character']),
    ...prose(M, R`Constructs it does not understand become \textit{raw} nodes that are shown but never rewritten.`, 1, ['that are shown but never']),
    ...prose(Rs, R`We generated random edits against three templates and compared the file
before and after each one.`, 1, ['generated random edits']),
    ...prose(Rs, R`No edit changed a byte outside its intended range.`, 1, ['No edit changed a byte']),
    ...im(M, R`$T$`, 1, [{ item: 53 }]),
    ...im(M, R`$\pi(T)$`, 1, [{ item: 57 }, { item: 59 }]),
    ...im(M, R`$e$`, 1, [{ item: 65 }]),
    ...im(M, R`$\sigma(e)$`, 1, [{ item: 68 }]),
    ...dm(M, R`\begin{align}
  \pi(\sigma(e)(T)) &= e(\pi(T)), \label{eq:commute} \\
  |\sigma(e)| &\le |e| + c . \label{eq:minimal}
\end{align}`, 1, [{ item: 74 }, { item: 86 }, { item: 99 }]),
    ...cite(I, R`\cite{knuth1984}`, 1, [hour(-7), hour(-4), hour(-1)]),
    ...ref(I, R`\ref{sec:method}`, 1, [{ find: 'follows. Section II', at: 'end', dx: -2 }]),
    ...ref(I, R`\ref{sec:results}`, 1, [{ find: 'III reports what', at: 'start' }]),
    ...ref(Rs, R`\ref{tab:ablation}`, 1, [{ find: 'I summarises', at: 'start' }]),
    ...head(I, R`\section{Introduction}`, 1, [{ item: 22 }]),
    ...head(M, R`\subsection{Lossless parsing}`, 1, [{ item: 43 }]),
    ...cap('tables/ablation.tex', R`\caption{Edits checked per template}`, 1, [{ item: 119 }]),
    ...cap(Rs, R`\caption{Placeholder for the latency plot.}`, 1, [{ item: 142 }]),
  ];
  specs['ieee-multifile#refuse'] = [
    refuse(1, { item: 93 }, 'generated equation number (1)'),
    refuse(1, { item: 117 }, 'generated "TABLE I" label'),
    refuse(1, { item: 140 }, 'generated "Fig. 1." label'),
    refuse(1, { item: 159 }, 'bibliography entry'),
  ];
}

// ---------------- real-biblatex-subfiles ----------------
{
  const In = 'intro.tex', Mo = 'sections/model.tex', Ex = 'sections/experiments.tex', Di = 'sections/discussion.tex';
  specs['real-biblatex-subfiles'] = [
    ...prose(In, R`A greenhouse has many zones, and each zone wants its own amount of water.`, 1, ['A greenhouse has many', 'each zone wants']),
    ...prose(In, R`Growers set a timetable once and rarely change it \autocite{lund21}.`, 1, ['Growers set a timetable', 'rarely change it']),
    ...prose(Mo, R`Let $s_i$ be the soil moisture in zone $i$.`, 1, ['be the soil moisture']),
    ...prose(Ex, R`We ran the rule in four houses for one season and compared it with the
timetable.`, 1, ['We ran the rule', 'compared it with the timetable']),
    ...prose(Ex, R`Water use fell in every house; \textcite{lund21} report similar
numbers for a larger site.`, 1, ['Water use fell', 'similar numbers for a larger']),
    ...prose(Di, R`As \textcite{verhoeven19} observe, a fixed timetable wastes water.`, 2, ['a fixed timetable wastes water']),
    ...prose(Di, R`Adaptive
schedules \autocite{lund21} do better, and the gain grows with the size of the
house \autocite[chapter~4]{verhoeven19}.`, 2, ['do better, and the gain grows', 'with the size of the house']),
    ...im(Mo, R`$s_i$`, 1, [{ item: 12 }, { item: 13 }]),
    ...im(Mo, R`$i$`, 1, [{ item: 17 }]),
    ...im(Mo, R`$\theta_i$`, 1, [{ item: 32 }]),
    ...im(Mo, R`$\delta$`, 1, [{ item: 37 }]),
    ...dm(Mo, R`\begin{equation}
  s_i < \theta_i - \delta,
\end{equation}`, 1, [{ item: 19 }, { item: 22 }, { item: 27 }]),
    ...cite(In, R`\autocite{lund21}`, 1, ['(Lund 2021)']),
    ...cite(Ex, R`\textcite{lund21}`, 1, ['Lund (2021)']),
    ...cite(Di, R`\textcite{verhoeven19}`, 2, ['Verhoeven (2019)']),
    ...cite(Di, R`\autocite{lund21}`, 2, ['(Lund 2021)']),
    ...cite(Di, R`\autocite[chapter~4]{verhoeven19}`, 2, ['(Verhoeven 2019, chapter 4)']),
    ...head(In, R`\section{Introduction}`, 1, [{ item: 4 }]),
    ...head(Mo, R`\section{Model}`, 1, [{ item: 9 }]),
    ...head(Di, R`\section{Discussion}`, 2, [{ item: 2 }]),
  ];
  specs['real-biblatex-subfiles#refuse'] = [
    refuse(1, { item: 46 }, 'page number'),
    refuse(1, { item: 29 }, 'generated equation number (1)'),
    refuse(1, { item: 7 }, 'generated section number'),
    refuse(3, { item: 0 }, 'generated References heading'),
    refuse(3, { item: 1 }, 'bibliography entry'),
  ];
}

// ---------------- real-elsevier ----------------
{
  const f = 'main.tex';
  specs['real-elsevier'] = [
    ...prose(f, R`River gauges are read far more often than the water changes.`, 1, ['River gauges are read far', 'than the water changes']),
    ...prose(f, R`We pick the
readings that matter and show that a tenth of them recover the same
flow curve.`, 1, ['readings that matter', 'a tenth of them recover']),
    ...prose(f, R`Gauges report every minute, yet daily flow moves slowly \cite{lindqvist19}.`, 1, ['Gauges report every minute', 'daily flow moves slowly']),
    ...prose(f, R`We ask which readings can be dropped.`, 1, ['We ask', 'which readings can be dropped']),
    ...prose(f, R`Let $q(t)$ be the flow.`, 1, ['be the flow.']),
    ...prose(f, R`Keeping a tenth of the readings gives the same curve to within noise.`, 1, ['gives the same curve', 'to within noise']),
    ...prose(f, R`We thank the station crews for their patience.`, 1, ['station crews for their']),
    ...im(f, R`$q(t)$`, 1, [{ item: 24 }, { item: 25 }, { item: 26 }, { find: ') be the flow', at: 'start', dx: 1 }]),
    ...dm(f, R`\begin{equation}
  |q(t)-q(t_0)| > \epsilon .
\end{equation}`, 1, [{ item: 29 }, { item: 34 }, { item: 38 }, { item: 43 }]),
    ...cite(f, R`\cite{lindqvist19}`, 1, [{ find: 'slowly [1]', at: 'end', dx: -7 }, { find: 'slowly [1]', at: 'end', dx: -4 }, { find: 'slowly [1]', at: 'end', dx: -1 }]),
    ...head(f, R`\section{Introduction}`, 1, [{ item: 16 }]),
    ...head(f, R`\section{Results}`, 1, [{ item: 46 }]),
    ...head(f, R`\section*{Acknowledgments}`, 1, [{ item: 48 }]),
  ];
  specs['real-elsevier#refuse'] = [
    refuse(1, { item: 45 }, 'generated equation number (1)'),
    refuse(1, { item: 51 }, 'bibliography entry'),
    refuse(1, { item: 53 }, 'generated "Email address:" label'),
    refuse(1, { item: 60 }, 'generated \\today date'),
    refuse(1, { item: 13 }, 'generated "Keywords:" label'),
  ];
}

// ---------------- real-llncs ----------------
{
  const f = 'main.tex';
  const n = (item, occ, dx = 0) => ({ item, occ, dx });
  specs['real-llncs'] = [
    ...prose(f, R`We count cycles that never share an edge with a longer cycle.`, 1, ['We count cycles that', 'with a longer cycle']),
    ...prose(f, R`A short
argument bounds their number and a small program confirms the bound.`, 1, ['a small program confirms']),
    ...prose(f, R`Cycles in sparse graphs are well studied \cite{brandt18}.`, 1, ['Cycles in sparse', 'are well studied']),
    ...prose(f, R`Quiet cycles are
a new kind and we bound them here.`, 1, ['a new kind and we']),
    ...prose(f, R`A graph on $n$ vertices has at most $n$ quiet cycles.`, 1, ['vertices has at most', 'quiet cycles.']),
    ...prose(f, R`Charge each quiet cycle to its smallest vertex.`, 1, ['Charge each quiet cycle']),
    ...prose(f, R`No vertex is charged twice.`, 1, ['No vertex is charged']),
    ...prose(f, R`Every quiet cycle has a vertex of degree two.`, 1, ['vertex of degree two']),
    ...prose(f, R`We thank the reading group for many careful questions.`, 1, ['reading group for many']),
    ...im(f, R`$n$`, 1, [n(32, 0), n(32, 0, 1.5), n(36, 1), n(36, 1, -1.5)]),
    ...cite(f, R`\cite{brandt18}`, 1, [{ find: 'studied [1]', at: 'end', dx: -7 }, { find: 'studied [1]', at: 'end', dx: -4 }, { find: 'studied [1]', at: 'end', dx: -1 }]),
    ...head(f, R`\section{Introduction}`, 1, [{ item: 22 }]),
    ...head(f, R`\section{Bound}`, 1, [{ item: 27 }]),
    ...head(f, R`\subsubsection*{Acknowledgements.}`, 1, [{ item: 45 }]),
  ];
  specs['real-llncs#refuse'] = [
    refuse(1, { item: 20 }, 'generated section number'),
    refuse(1, { item: 42 }, 'generated "Lemma 1." label'),
    refuse(1, { item: 28 }, 'generated "Claim." label'),
    refuse(1, { item: 48 }, 'generated References heading'),
    refuse(1, { item: 49 }, 'bibliography entry'),
  ];
}

// ---------------- real-tikz ----------------
{
  const f = 'main.tex';
  const q = (item, occ) => ({ item, occ });
  specs['real-tikz'] = [
    ...prose(f, R`A queue of fixed length drops its oldest entry when a new one arrives.`, 1, ['A queue of fixed', 'drops its oldest', 'oldest entry when', 'when a new one arrives']),
    ...prose(f, R`Figure~\ref{fig:flow} sketches the flow.`, 1, ['sketches the flow']),
    ...prose(f, R`The mean wait grows with the arrival rate, as Figure~\ref{fig:wait} shows.`, 1, ['The mean wait grows', 'arrival rate, as']),
    ...prose(f, R`The core is one function; the call \lstinline|push(q, x % 8)| keeps the index in range,
and \lstinline!q.len! is the length.`, 2, ['The core is one function', 'keeps the index in range', 'is the length']),
    ...prose(f, R`The queue is small, and Algorithm~\ref{alg:serve} serves it in constant time.`, 2, ['The queue is small', 'serves it in constant time']),
    ...im(f, R`$Q$`, 2, [q(52, 0), q(58, 1), q(73, 2)]),
    ...im(f, R`$x \leftarrow$`, 2, [{ item: 67 }]),
    ...im(f, R`$x$`, 2, [{ item: 77 }]),
    ...ref(f, R`\ref{fig:flow}`, 1, [{ find: 'arrives. Figure 1', at: 'end', dx: -2 }]),
    ...ref(f, R`\ref{fig:wait}`, 1, [{ find: 'as Figure 2', at: 'end', dx: -2 }]),
    ...ref(f, R`\ref{alg:serve}`, 2, [{ find: 'The queue is small, and Algorithm 1', at: 'end', dx: -2 }]),
    ...head(f, R`\section{Idea}`, 1, [{ item: 4 }]),
    ...head(f, R`\section{Measurements}`, 1, [{ item: 15 }]),
    ...head(f, R`\section{Code}`, 2, [{ item: 2 }]),
    ...cap(f, R`\caption{Entries move from left to right.}`, 1, ['Entries move from left']),
    ...cap(f, R`\caption{Mean wait against arrival rate.}`, 1, ['Mean wait against arrival']),
    ...cap(f, R`\caption{Serve one entry}`, 2, ['Serve one entry']),
  ];
  specs['real-tikz#refuse'] = [
    refuse(1, { item: 43 }, 'page number'),
    refuse(2, { item: 82 }, 'page number'),
    refuse(2, { item: 45 }, 'generated "Algorithm 1:" label'),
    refuse(1, { item: 2 }, 'generated section number'),
    refuse(1, { item: 13 }, 'generated section number'),
  ];
}

// ---------------- real-xelatex ----------------
{
  const m = 'main.tex', g = 'chapters/gaps.tex';
  specs['real-xelatex'] = [
    ...prose(m, R`We fill gaps in a daily series and keep the original values untouched.`, 1, ['We fill gaps in a daily', 'original values untouched']),
    ...prose(g, R`A gap is a run of missing days.`, 1, ['A gap is a run', 'missing days']),
    ...prose(g, R`We call it short when $n \le 3$ and long
otherwise.`, 1, ['We call it short when', 'otherwise.']),
    ...prose(g, R`Short gaps are filled; long gaps are left empty and marked.`, 1, ['Short gaps are filled', 'long gaps are left empty']),
    ...prose(g, R`Naïve filling hides the gap, so every filled value carries a flag.`, 1, ['filling hides the gap', 'carries a flag']),
    ...prose(m, R`Die Lücke wird linear gefüllt, wenn sie kürzer als drei Tage ist.`, 1, ['wird linear', 'drei Tage ist']),
    ...prose(m, R`The fill rule is $f(x) = α x + β$, with $α, β ∈ ℝ$.`, 1, ['The fill rule is', ', with']),
    ...im(g, R`$n \le 3$`, 1, [{ item: 11 }, { item: 11, dx: -10 }, { item: 11, dx: 10 }]),
    ...im(m, R`$f(x) = α x + β$`, 1, [{ item: 22 }, { item: 22, dx: -25 }]),
    ...im(m, R`$α, β ∈ ℝ$`, 1, [{ item: 25 }]),
    ...head(g, R`\section{Gaps}`, 1, [{ item: 6 }]),
    ...head(m, R`\section{Example}`, 1, [{ item: 18 }]),
  ];
  specs['real-xelatex#refuse'] = [
    refuse(1, { item: 27 }, 'page number'),
    refuse(1, { item: 4 }, 'generated section number'),
    refuse(1, { item: 16 }, 'generated section number'),
    refuse(1, { item: 2 }, 'generated "Abstract" title'),
  ];
}
export default specs;
