# Walkthrough: the prelude (Pages P06)

Pages draws a paper in its own class's look. Part of that look cannot be read from a PDF: how TeX
breaks lines (`\tolerance`, `\hyphenpenalty`, the word space of the body font), and the top and
bottom of the text block on a one- or two-page paper. TeX knows these numbers, so the build asks it.
Every build now puts one line of TeX in front of the paper's root file. The line prints those numbers
into the log at `\begin{document}`, and the worker reads them back. The owner allowed this as
decision D2 (`docs/pages/DESIGN.md` section 4.4 and section 9), on two conditions: a test shows that
the output is identical with and without the line, and any build that goes wrong with the line is
built again without it.

This page explains each piece, why it is shaped the way it is, and what would break if it changed.

## The pieces

| File                                   | What it does                                                                                                                                                                                                         |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/latex/src/prelude.ts`        | The line (`PRELUDE`), the list of values it prints (`FIELDS`), and the parser (`parsePrelude`, `preludeLines`). It is pure and has no I/O.                                                                           |
| `apps/workers/src/prelude.ts`          | How the build uses the line: the latexmk options (`preludeArgs`), when the line is left out (`preludeFits`), and when a build is made again without it (`withoutPrelude`).                                           |
| `apps/workers/src/compile.ts`          | One new parameter, `prelude = true`, and one new result field, `prelude?: Prelude`. The latexmk run takes the options when the prelude is on, and there is one new branch after the first run. Nothing else changed. |
| `packages/latex/src/index.ts`          | One line that exports the module, so the worker (and the look job in P07) can import it.                                                                                                                             |
| `*.test.ts`, `prelude.sandbox.test.ts` | The unit tests for the parser and the decisions, and the sandbox test that holds the build to "identical".                                                                                                           |

## 1. The line

```
\AtBeginDocument{\typeout{PWLOOK1|paperwidth=\the\paperwidth|...|engine=...|PWEND}}
```

- **`\typeout` only.** It writes to the log and the terminal, and makes no box, no glue, no
  penalty, no mark and no whatsit, so nothing on any page can move. Every value is read with
  `\the`, `\fontname`, `\fontdimen`, `\fontcharwd` or `\sfcode`, or with an expandable test
  (`\ifdefined`, `\csname if@twocolumn\endcsname`). Nothing is assigned or defined, and no font is
  selected. A unit test bans the commands that would do any of that (`\def`, `\let`, `\global`,
  `\setlength`, `\hbox`, `\kern`, `\write`, `\special`, `\selectfont`, `\normalfont`, and so on).
- **Why `\AtBeginDocument`.** The numbers are only final once the class and the packages have set
  them. LaTeX's `\begin{document}` runs the kernel's own `\normalsize`, then the packages'
  begin-document code, then the paper's top-level code. Code given before `\documentclass`
  counts as the paper's own and comes first among it. At that moment the current font is the
  body font at its normal size, so the font values (word space, x-height, the hyphen's width) are
  the body's.
- **Why there is no `\normalfont\normalsize`.** The probe's `params.sh` selected the body font
  explicitly. On all 18 papers tried, the values are the same without that selection. Under
  LuaLaTeX, though, the selection moved one SyncTeX record: a kern that LuaTeX's font loader adds
  got a different (meaningless) file tag. Without the selection, the SyncTeX file is byte for byte
  the same as a build without the prelude. So the line only reads.
- **Engine-safe.** `\pdfpagewidth` exists in pdfTeX and XeTeX, and `\pagewidth` in LuaTeX; the line
  takes whichever is defined. `\languagename` is printed only where babel or polyglossia defines
  it. The same line runs on all three engines, and an `engine=` value says which one ran.
- **The values** are those of the probe's `truth.sh` and `params.sh`, plus some the design lists as
  "to add": `\evensidemargin`, `\if@twoside`, `\parskip`, the display, float and footnote spaces,
  whether the page is `\flushbottom`, `\brokenpenalty`, `\interlinepenalty`, `\parfillskip`, the
  language, and the engine. Since PAPER-SPACING it also prints a first-level list's lengths
  (`\topsep`, `\itemsep`, `\parsep`, `\leftmargini`), so that Pages sets the paper's own glue
  around lists (`apps/web/lib/pages/spacing.ts`). They are read as registers, as they stand at
  `\begin{document}`: running `\@listi` to read them would be an assignment. LaTeX's size files
  run `\@listi` as they load, so for article, amsart and acmart the registers hold the list's
  values (checked in the TeX image); IEEEtran sets `\topsep` only as a list starts, so its
  printed `\topsep` (6pt) is not the one its lists use (2pt). The font sizes for `\small`, `\large` and so on are left out:
  measuring them would need size commands run at `\begin{document}`, which load fonts, and a
  font that lacks a size then adds a warning the paper would not otherwise have.
- **The format.** `PWLOOK1` starts the line; the `1` is the version, so that P48 and P51 can add
  values under a new mark. `|` separates the values, because XeTeX font names contain spaces,
  `;` and `:`. The line has no `(` or `)`, because `compile.ts`'s `readingAt` takes brackets in the
  log as files opening and closing, and uses that to place warnings in files.

**What would break if it changed.** Anything that makes something (a `\special`, a `\write` to a
file, a box) can move text or change the PDF, and the sandbox test would fail. Selecting a font
brings back the LuaTeX SyncTeX difference. A `(` in the code shifts which file a warning is
reported in. Removing the version mark means a later change to the values could not be told
apart from this one.

**Changing the line changes two caches.** A build is reused for every later request with its
key, log and all, and a paper's look is made from that log and then kept through every body edit
(its key holds the preamble, not the body: `apps/workers/src/pagesjobs.ts` `lookKey`). Since
PAPER-SPACING the build's key holds the line's text (`apps/workers/src/builder.ts` `buildKey`), so
a build made with an older line is not reused: pressing Compile now with nothing edited builds
again, and its log has the new values. The look's key does not hold the line; a look is made
again only when `LOOK_VERSION` (`packages/latex/src/look.ts`) changes. Printing a new value
changes the look the fixtures make (written again with `LOOK_FIXTURES=write`), and a test in
`look.test.ts` pins that by version, so it fails until the version is bumped. Without the bump,
a paper that already had a look would never get the new value.

## 2. Getting the line into the build: `preludeArgs`

Without the prelude, latexmk runs `pdflatex <options> "main.tex"`, and TeX opens `main.tex` as the
file named on its command line. With the prelude, the command line becomes

```
pdflatex <options> "<PRELUDE>\csname @@input\endcsname" '"'"main.tex"'"'
```

That command is built from two latexmk options: `-pretex=<PRELUDE>\csname @@input\endcsname`, and
`-pdflatex=pdflatex %O %U '"'%S'"'` (or `-xelatex=`, `-lualatex=`, according to the engine).

- **TeX's own `\input`** (`\@@input`, which LaTeX keeps under that name), not LaTeX's
  `\input{...}`. LaTeX's version, which latexmk's ready-made `-usepretex` uses, also runs LaTeX's
  file hooks and sets `\CurrentFile`. A paper that prints `\CurrentFile` showed `main.tex` with
  `-usepretex` and nothing without it. With the primitive, it shows nothing in both builds.
- **The quotes around the name.** TeX reads a name with spaces from its command line by quoting
  it. With the quotes, `\jobname` and the files TeX writes are the same as without the prelude,
  for `my paper.tex`, `it's.tex`, `a{b}.tex`, `-dash.tex` and a root in a folder with a space
  (all in the sandbox test).
- **The shell.** latexmk runs its commands through `/bin/sh` inside the container, as it already
  does for every build, with the `-pretex` code in double quotes. A unit test therefore holds that
  the code contains only letters, digits, `\{}@=|.` and space, and that every backslash starts a
  control word. There is no `$`, backtick, `"`, `%` (latexmk's own placeholder character) or `\\`.
  The code is a constant in our source; nothing from the paper goes into it.
- **The sandbox is unchanged.** It is the same `sandbox()` call: no network, a read-only root, no
  capabilities, `-no-shell-escape`, the same time, memory, CPU and process limits, the same user.
  The prelude adds no `\write18` and cannot ask for one.

**What would break if it changed.** Going back to `-usepretex` brings back the `\CurrentFile`
difference. Dropping the quotes means a root name with a space fails with the prelude, so every
build of such a paper runs twice. A character outside the allowed set in the code could be read by
the shell. The test fails first.

## 3. When the line is left out: `preludeFits`

TeX reads the first line of the file named on its command line when it starts with `%&`: that line
names a format (`%&pdftex`) or a character translation (`%&-translate-file=...`). With the prelude
in front, TeX does not read it, and the sandbox test shows the difference: a LaTeX paper that
starts with `%&pdftex` fails without the prelude (plain TeX's format) and builds with it. So a root
file whose first line starts with `%&` (after a byte-order mark, if it has one) is built without
the prelude from the start. A root file that cannot be read here as a plain file (a link) is
treated the same way.

**What would break.** Without this check, such a paper would build differently with the prelude,
and nothing would notice, because the build succeeds.

## 4. The fallback: `withoutPrelude`, and the branch in `compile()`

After the first run with the prelude, the build stands only if latexmk succeeded (exit 0) **and**
the log has exactly one `PWLOOK1` line. Anything else is built again **from nothing and without the
prelude**. That covers:

- any failure: a TeX error, no PDF, or a timeout (137). The owner's rule is that any failure means
  building again without the line;
- success with no line: the hook never ran (a class that removes top-level begin-document code;
  `\RemoveFromHook{begindocument}[top-level]` is in the test);
- success with two lines: something ran the hook again.

**Why "from nothing".** A failed run can leave a half-written `.aux` behind. Starting again from the
project's files gives the build that a first build without the prelude would give, and a warm
build that fails is already built again from nothing (the existing branch). So a failing paper
still costs at most two runs. Before this change it was one run from nothing, or two after a warm
start; now it is always two.

**What it costs.**

- A paper with an error in it is now always built twice: the run with the prelude fails, and then
  the run without it fails the same way. Before, a cold build of such a paper ran once.
- A build that times out now times out twice: two times the limit, 2 × 60 s by default. That
  follows the owner's rule ("any failure"). If that is too much, the change is one condition in
  `withoutPrelude` (do not retry on 137), but it would no longer be "any failure".
- A paper that succeeds pays nothing: one run, as before, and its log has one more line.

**The result.** `CompileResult.prelude` holds the parsed values when the build that stands ran with
the prelude. It is absent when the prelude was off, did not fit, or the build fell back. The
builder does not store the field yet. The look job (P07) reads the values from the stored log with
`parsePrelude`.

**What would break.** Without the line-count check, a build where the hook did not run would look
fine and simply have no numbers. With the check, it is built again, which costs one more run for
such rare papers but makes sure we never keep a build the prelude did something unexpected to.
Retrying with the prelude after a failure, instead of without it, would let the line be the reason
a paper fails.

## 5. The parser: `parsePrelude`

- It looks for lines that _start_ with `PWLOOK1|` and end with `|PWEND`. TeX also echoes its
  command line at the top of the log (`**\AtBeginDocument{...`): that holds the code, not the values,
  and does not start with the mark. A line quoted in an error's context (`l.12 PWLOOK1...`) does
  not start with the mark either.
- TeX wraps long log lines at `max_print_line` by inserting a newline. The sandbox sets
  `max_print_line=10000`, so that does not happen; the parser takes the newlines out anyway, so a
  log from a default TeX (wrapped at 79) reads the same. There is a unit test for this.
- Every value is typed: lengths become numbers of TeX points, skips become
  `{ width, stretch, stretchUnit, shrink, shrinkUnit }` (with `fil`, `fill` and `filll`), counts
  become integers, `twocolumn`/`twoside`/`flushbottom` become booleans, and the font name stays as
  TeX printed it. A value that does not parse, or one this engine does not have, is left out
  rather than guessed.
- If there is no line, or more than one, the result is `undefined`.

## 6. The evidence

`apps/workers/src/prelude.sandbox.test.ts` builds every paper twice, with and without the prelude,
with the same date stamp. The papers are every fixture paper, XeLaTeX and LuaLaTeX as well, the
shell-escape probe, the five encoding fragments (which do not build either way), the six corpus
papers, and twelve short papers in classes no fixture uses: minimal, letter, beamer, memoir,
scrartcl, revtex4-2, standalone with TikZ, amsbook, a two-column report with `\flushbottom`, babel,
microtype, and geometry with fancyhdr. For each paper it checks:

- the same `ok`, timeout, diagnostics, labels, files read, number of TeX passes and `.bbl`;
- every text item of every page with `comparePage`/`pageMatches` (the same text, and x, y and
  width within 0.05 pt);
- the SyncTeX file byte for byte;
- that a paper that builds has TeX's numbers, from the engine that ran;
- that the values equal the probe's `truth.txt` and `params.txt`. acmart is the one exception: the
  probe's machine had no Linux Libertine, so its body font there was cmr9. The test uses what the
  probe's own `params.sh` prints in the TeX image for those eight font values. The geometry matches
  `truth.txt` as it is.

The number of passes is only comparable because latexmk reads file times to the nanosecond
(`LATEXMK_HIRES` in `compile.ts`). With its own whole-second times, a pass that rewrote a file
(biblatex's `.run.xml`, a `.aux`) in the same second as the pass before, to the same size, was
missed by chance: `real-biblatex-subfiles` took 3 or 4 passes from one build to the next, with or
without the prelude.

Other tests show that a paper the prelude breaks is built without it, that a `%&` root is built
without it, that root names with spaces, quotes and braces build the same, and that a warm build
keeps the values.

## Questions a reviewer might ask

- _What happens if the worker dies between the two runs?_ Nothing new. The job is retried like any
  build, starts from nothing and takes the same path.
- _What if a class redefines `\AtBeginDocument`?_ Our code is registered before the class is
  loaded, through the kernel's hook. A class that later empties that hook takes our line with it,
  so the log has no line and the build is made again without the prelude.
- _What if a paper prints `\jobname` or `\CurrentFile`?_ Both are the same with and without the
  prelude; the sandbox test prints them.
- _Can the line leak paper text?_ It prints registers and the body font's name, never anything
  the paper typed.
