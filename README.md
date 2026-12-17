<div align="center">

# PaperWeave

**Write the paper together. Keep the LaTeX.**

A collaborative writing workspace for small research teams: a visual editor over your LaTeX
source, a source editor, and the compiled PDF, side by side, with review and an optional
assistant in a drawer beside them.

It runs at [paperweave.tech](https://paperweave.tech), by invitation: anyone else who asks to
sign in joins a waitlist.

[![CI](https://github.com/pranav-ramanathan/PaperWeave/actions/workflows/ci.yml/badge.svg)](https://github.com/pranav-ramanathan/PaperWeave/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%E2%89%A5%2022.18-5fa04e?logo=nodedotjs&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-10-f69220?logo=pnpm&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)

[Quick start](#quick-start) · [Features](#features) · [How it fits together](#how-it-fits-together) · [Docs](#documentation) · [Testing](#testing)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/editor-dark.png">
  <img src="docs/images/editor-visual-light.png" alt="The PaperWeave editor: the app bar with Menu, the paper's title, History, Files, Review, Assistant, the version and Share; the file sidebar with an outline; Pages, the paper drawn as its PDF's pages, with its toolbar and the note that it matches the PDF; and the Review drawer with a proposed change and a comment" width="100%">
</picture>

</div>

---

## Why PaperWeave

Most of a paper is written by several people, in LaTeX, with a deadline. PaperWeave keeps the
source as the one truth and puts everything a team needs around it: writing without markup when
you want to, the PDF always one glance away, and review that happens on the text rather than in
a separate thread of emails.

|                            |                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **Your LaTeX stays yours** | The visual view is a projection of the source. What it cannot show stays as raw LaTeX, and files you did not touch are kept byte for byte. |
| **Review on the text**     | Comments are anchored to a passage. Proposed changes show their diff and flag what they change about a claim.                              |
| **Private by default**     | Spelling and grammar run on your own LanguageTool. Builds run in a container with no network.                                              |
| **Several versions**       | Start a linked version of a paper, work on it, and merge it back.                                                                          |

## Features

### Write

- **Opens in the editor.** Opening a paper takes you straight to its root `.tex` file. The page
  that used to open first, with the paper's files, revisions and settings, is now at
  `/projects/<id>/overview`, and in the editor's **Menu**.
- **A workspace frame.** The app bar has the **Menu**, the paper's title (click to rename it),
  **Share**, **History**, **Review** and the **Assistant**. The file sidebar folds away
  (<kbd>Mod</kbd>+<kbd>\</kbd>) and has an outline of the headings; switching files keeps the
  frame and the PDF where they are.
- **Pages, source editor, PDF.** Switch between Pages (the paper drawn as its PDF's pages, and
  typed on directly) and the source of the same file. The PDF has its own toolbar: Recompile with
  options, a badge for the build's diagnostics, Logs, download, and zoom. It says when the PDF on
  screen is older than your latest edits, and you can jump from a place in the PDF to its line in
  the text. A large PDF is downloaded once and reused, so the PDF view and Pages do not each
  fetch it.
- **In the source view:** completion for `\cite{`, `\ref{` and `\begin{` (which adds the
  matching `\end`), error markers from the build, and <kbd>Mod</kbd>+<kbd>S</kbd> to compile.
- **In Pages:** find and replace, `$…$` for inline maths, and a list of commands when you type
  `\`. Tools that do not fit the toolbar's one row go into a **More tools** menu.
- **Equations, citations, references, figures, tables.** Inserted from the toolbar, the keyboard
  or a menu at the caret. Maths is drawn with KaTeX.
- **Live co-editing.** Everyone on a paper edits the same files at once, with presence, and a
  line saying when your edits are saved. **Share** invites people by email and sets their role.
- **Resizable panes.** From 60rem wide, drag (or use the arrow keys on) the handle between the
  text and the PDF. The sizes are kept in your browser.
- **Printed matter, light and dark.** Every screen outside Pages is laid out as a printed sheet:
  titles and reading text in Latin Modern, buttons and menus in Atkinson Hyperlegible Next, both
  self-hosted. The direction is written down in
  [`.claude/design/DESIGN.md`](.claude/design/DESIGN.md).

### Review

- **Comments and threads** anchored to the selected text, with replies, resolve and delete.
- **Proposed changes** that show the old and new wording and the reason, and are accepted,
  rejected, changed or withdrawn by people.
- **Claim flags.** When a proposal changes numbers, units, negation, direction, certainty,
  causation, scope or citations, it says so before anyone decides.
- **Scientific critique by a model**, off by default. It is used only when a deployment names a
  provider and has credentials, and the paper's owner allows it for that paper. Nothing it
  suggests is applied without a person.
- **Spelling and grammar** from LanguageTool, run on your own machine.

The Review and Assistant tabs share a drawer on the right; the app bar shows how many reviews
are open.

### Assistant

A chat in the drawer that knows the manuscript, for proofreading, tightening prose, checking
claims and citations, fixing a compile error, or drafting an equation or table. It is **off for
every paper** until the paper's owner turns it on in Settings, and until then no text, outline
or bibliography is sent to any model. Every edit it suggests arrives as a **proposed change**,
flagged when it changes a claim, and waits for a person to accept it.

Replies and model reviews run on a model account. A person can connect their own in the paper's
Settings: an Anthropic key, or an OpenRouter account. Their Anthropic key is tried first, then
OpenRouter, and requests through OpenRouter refuse providers that collect data. A deployment can
also name a provider of its own, used when the person asking has no working key (see
[Optional settings](#optional-settings)). Either way the paper's owner has to allow it first.

### Build and submit

- **Sandboxed builds.** Every compile runs in a Docker container with no network, in the
  `paperweave-tex` image (TeX Live and latexmk), with BibTeX or Biber found for you.
- **Edit in the PDF (behind a flag).** Click a `\cite`, an inline formula or a display formula
  in the compiled PDF to edit exactly that source in a small window; applying it changes only
  that piece and rebuilds. It answers about 90% of clicks on citations, 68% on inline maths and
  60% on display maths, and refuses the rest with a reason. It works with pdfLaTeX only, and is
  off unless it is [switched on](#optional-settings). Details and limits:
  [`docs/pdf-edit-mvp.md`](docs/pdf-edit-mvp.md).
- **CSV charts.** Describe a data file, pick a chart, and it is drawn for the paper with Vega-Lite.
- **Check before submitting.** Missing files, undefined labels, unresolved citations, compiler
  warnings and stale charts, in one place.
- **Import and export.** Start from a template (article, IEEE conference paper, AMS article) or
  import a ZIP, `.tar.gz`, `.tgz` or `.tar` of a LaTeX project, from the import window or by
  dropping it on the papers list. The **Menu** downloads the source as a ZIP (with or without the
  review data) and the PDF, and opens the check before submitting.

### Versions

A **version** is a linked copy of a paper begun at one of its revisions, up to 10 for each paper.
Owners and editors can start one, work on it with the same review tools, and merge it back.
They are on by default; set `VERSIONS=0` to turn them off for everyone.

**GitHub sync is coming.** A paper will be linked to a branch of a GitHub repository, with Push
and Pull done with each person's own GitHub rights; a pull lands in a version. Parts of it are
merged, but it is switched off (`GITHUB_SYNC=0`, the default) and not ready to use.

### Accounts

- **Sign in** with a link or a six-digit code, both in one email, or with an email address and a
  password. Signing up with a password sends a confirmation link that asks for the password
  again; a forgotten password is reset by email.
- **By invitation.** In production only the addresses a deployment lists (`SIGNUP_ALLOW`), people
  they invite, and people who already have an account can sign in. Anyone else gets the same
  answer and joins the waitlist.
- **Your account** (`/account`): change your display name, sign out of all devices, or delete the
  account.
- **Help, privacy and terms** are at `/help`, `/privacy` and `/terms`.

<details>
<summary><strong>What happens to each kind of paper on import</strong></summary>

<br>

Document classes tried from real and synthetic fixtures include `article`, `IEEEtran`, `amsart`,
`acmart`, `elsarticle` and `llncs`, with `pdflatex` or `xelatex` and BibTeX or Biber. How much of
each paper's prose can be edited visually, and which files are edited in source only, is listed
per paper in [`docs/import-matrix.md`](docs/import-matrix.md). That file is written by a test
from the papers themselves, so it cannot drift.

</details>

## Screens

<table>
  <tr>
    <td width="50%"><img src="docs/images/papers-list-light.png" alt="The papers list: the heading Your papers, a New Paper button, the filters All Papers, Your Papers, Shared with You and Needs Review, a search box, a sort menu, and three papers, each with its owner and when it was last edited"></td>
    <td width="50%"><img src="docs/images/chart-light.png" alt="The chart page: a line chart of latency drawn from a CSV file, with the controls for its kind and axes below it"></td>
  </tr>
  <tr>
    <td align="center"><sub>Your papers: search, filter, sort, start a new one</sub></td>
    <td align="center"><sub>A chart drawn from a CSV file in the paper</sub></td>
  </tr>
</table>

<sub>Screenshots are of papers made from the built-in templates, with their sample text, in a local database made for the pictures. The chart's numbers are made up, and the address is at example.org.</sub>

## Quick start

You need Node 22.18 or newer, [pnpm](https://pnpm.io) and Docker.

```bash
pnpm install
pnpm lint && pnpm typecheck && pnpm test
```

Run the app at http://localhost:3000. It needs the local services (PostgreSQL, an S3-compatible
object store, a mail catcher and LanguageTool), a migrated database and its settings:

```bash
docker compose -f infra/compose.yaml up -d --wait
```

```bash
cp .env.example apps/web/.env.local
```

```bash
pnpm --filter @paperweave/server migrate
```

```bash
pnpm dev
```

> [!NOTE]
> Sign-in links and codes are emailed, and so is the link that confirms a new password account.
> Locally they arrive at http://localhost:8025. In development anyone may sign in; a deployment
> lets in only the addresses in `SIGNUP_ALLOW`.

Signed out, the home page is the public welcome page. Signed in, it is the papers list. Opening a
paper goes straight to its editor.

### Live editing and the PDF

Live editing needs the sync server too, in a second terminal:

```bash
pnpm --filter @paperweave/sync start
```

The PDF beside the editor needs the build worker, in a third. It uses Docker and the TeX image:

```bash
docker build -t paperweave-tex infra/tex
```

If Docker's current builder is not the default one (`docker buildx ls` marks the current one with
`*`; a `docker-container` builder, say), that build can finish and leave the image in the builder's
cache only. Add `--load`: `docker build --load -t paperweave-tex infra/tex`.

```bash
pnpm --filter @paperweave/workers start
```

Until the image is there the worker says so, with the command, and looks for it again every 15
seconds; papers wait to be built meanwhile. A build that waits more than two minutes is said to be
waiting, in the build pane and in Pages.

### Pages

Pages, the writing view that draws the paper as its PDF's pages, is on by default: there is no
line to add. To use it:

1. Pull `main` first: Pages changes every day.
2. Run all three: the web app, the sync server and the build worker with the TeX image (above).
   Pages draws each paper from its builds, so without the worker it has only the text to show.

With Pages on, the worker stores the fonts the page is drawn in before it says it is ready:

```
fonts: … of the class looks' faces stored (… ms)
build worker ready, toolchain sha256:…
```

No `fonts:` line before `build worker ready` means the worker is running with `PAGES=0`. In the
editor, a `.tex` file's view buttons say **Pages** and **Source**; **Visual** there means the web
app is running with `PAGES=0`.

`PAGES=0` turns Pages off and brings back the old visual view. It is kept only for that view's
tests until they are retired ([`docs/settings.md`](docs/settings.md)). Set it for the web app and
the worker alike, and restart the worker after changing `.env.local`: it reads the file only when
it starts.

### Optional settings

These are off until you decide otherwise. Every setting is listed in
[`docs/settings.md`](docs/settings.md).

- **Edit in the PDF.** Set `PAPERWEAVE_PDF_EDIT=1` for the web app and the build worker, and
  `NEXT_PUBLIC_PDF_EDIT=1` when the web app is built. All three places are needed; the worker makes
  an extra build with position markers after each successful pdfLaTeX build.
- **The Assistant and model reviews.** `MODEL_PROVIDER=anthropic` (with `ANTHROPIC_API_KEY`) gives
  the deployment a key of its own. Leave it unset until the owner has decided what the provider
  may keep. `MODEL_KEYS_KEK` lets people save their own Anthropic key or OpenRouter account; it
  encrypts them. With either, each paper's owner still has to turn it on for that paper.
- **Checking new passwords against leaked ones.** `PASSWORD_LEAK_CHECK=on`. Unset, there is no
  check and no call to another service.
- **GitHub sync.** Not ready: leave `GITHUB_SYNC` unset.

> [!WARNING]
> The editor workbench from Phase B is at `/spike` when the server is started with `SPIKE=1`. It
> needs none of the above, and is switched off otherwise because it compiles LaTeX for anyone
> without signing in. Never set it in a deployment.

## How it fits together

```mermaid
flowchart LR
  browser["Browser<br/>visual · source · PDF"]
  web["apps/web<br/>Next.js, sign-in, pages"]
  sync["apps/sync<br/>live co-editing"]
  workers["apps/workers<br/>builds · charts · imports"]
  tex["paperweave-tex<br/>Docker, no network"]
  pg[("PostgreSQL")]
  s3[("S3 object store")]
  lt["LanguageTool"]
  mail["Mail"]

  browser --> web
  browser <--> sync
  web --> pg
  web --> s3
  web --> lt
  web --> mail
  sync --> pg
  sync --> s3
  workers --> pg
  workers --> s3
  workers --> tex
  gitsync["apps/gitsync<br/>GitHub sync, off by default"]
  github["GitHub"]
  gitsync -.-> pg
  gitsync -.-> s3
  gitsync -.-> github
```

| Part              | What it is                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/web`        | The web app: Next.js and React, Tailwind CSS v4 and Radix, CodeMirror for source, Tiptap for the visual view, PDF.js for the preview |
| `apps/sync`       | The sync server. Holds the open files (Yjs) and keeps a lock in the database, so there must be exactly one                           |
| `apps/workers`    | Build, chart and import workers. They start a Docker container for every build and chart                                             |
| `apps/gitsync`    | GitHub sync's own process, the only one that holds the GitHub App's secret. Not ready; it runs only when `GITHUB_SYNC=1`             |
| `packages/server` | Shared server code: access rules, revisions, versions and merging, review, claim flags, migrations                                   |
| `packages/layout` | Line breaking and hyphenation for Pages                                                                                              |
| `packages/latex`  | LaTeX parsing that keeps every byte of the source                                                                                    |
| `packages/bridge` | The link between the visual document and the source                                                                                  |
| `infra/`          | Local services (`compose.yaml`), the TeX image, backup and restore scripts, systemd units, the one-server deploy (`prod/`)           |

[paperweave.tech](https://paperweave.tech) runs on one Oracle Cloud server with Docker Compose and
Caddy ([`docs/deploy-server.md`](docs/deploy-server.md), files in `infra/prod/`). The database and
the file store are backed up every night, encrypted, to Backblaze B2, and a restore from there has
been practised ([`docs/restore-drill.md`](docs/restore-drill.md)). A failed backup or a disk over
75% full emails the owner, and a [scheduled workflow](.github/workflows/uptime.yml) checks every
ten minutes that the site answers and that its certificates are not about to expire. The web app
sends security headers (a content security policy among them), and Caddy adds HSTS and serves
`/.well-known/security.txt`.

Where another deployment runs is its owner's choice. The web app can also run on Vercel with the rest on one machine you own
([`docs/deploy.md`](docs/deploy.md)), or the sync server, Postgres and the store can run on
Railway ([`docs/deploy-railway.md`](docs/deploy-railway.md)). Every setting each
service reads is in [`docs/settings.md`](docs/settings.md).

## Testing

Run the Pages editor, layout, and script unit tests with this command. The run stops at the first
failure with zero retries.

```bash
pnpm test apps/web/lib/pages packages/layout scripts/pages --bail=1 --retry=0
```

Use Vitest watch to rerun a test on save. Change the file path to select another suite, and omit
`-t` to run the whole file.

```bash
pnpm exec vitest watch apps/web/lib/pages/keys.test.ts --bail=1 --retry=0 \
  -t 'a fallback click switches the visual sides of the same wrapped caret'
```

For the same wrapped-caret assertion, the fast watcher reloads the shared check and `selection.ts`
on save.

```bash
node scripts/pages/watch-check.ts apps/web/lib/pages/keys.fixture.ts apps/web/lib/pages/selection.ts
```

The first file exports a `name` and a `check` function that receives the second file's module.
The watcher reloads those two files. Use Vitest watch for edits to their imports or for a full suite.
Restart the fast watcher when it reaches its module cache limit of 1,000 runs.

Compiling, the database and the object store need Docker:

```bash
docker build -t paperweave-tex infra/tex
docker compose -f infra/compose.yaml up -d --wait
pnpm test:sandbox
pnpm e2e
```

[CI](.github/workflows/ci.yml) runs lint, typecheck and the unit tests, the sandbox tests, the
browser tests in nine shards, the Pages browser tests in ten, and a dark-mode run.

The tests that watch for a slowdown (`*.bench.test.ts`, `*.perf.test.ts`, `bench.sandbox`), the
prelude check that builds every fixture twice (`prelude.sandbox`) and the grammar benchmark are left
out unless `SLOW=1` is set: CI runs them when what they guard changes, and every night.

On a pull request CI runs what the change needs: the unit tests that import what changed
(`vitest --changed`), and the browser specs and sandbox tests that
[`.github/test-areas.yml`](.github/test-areas.yml) maps its files to. A file no rule names runs
everything, and so do pushes to main, the nightly run and a pull request labelled `ci:full`. The
core (the editor's files, the Pages view, the shared packages, the build worker and the sync
server: the map's core rule) always runs everything. The `repeat` job runs every spec the pull
request adds or changes five times over (`--repeat-each 5`, three workers, no retries), leaving out
the timing tests, so that a test that fails one time in five fails on the pull request. The Pages
key-to-paint rows (`@timing`) run in their own `timing` job, alone on its runner. Like `pages-perf`,
it is not a required check: the longest task is wall time on a shared runner, and a stall of the
runner reads as a long key. A red row there still gets its cause found.

Editing in the PDF is off in browser test runs unless you set `PAPERWEAVE_PDF_EDIT=1`, and
`tests/e2e/pdf-edit.spec.ts` only runs with it:
`PAPERWEAVE_PDF_EDIT=1 pnpm e2e --project=e2e tests/e2e/pdf-edit.spec.ts`.

<details>
<summary><strong>Test slots: running browser tests side by side</strong></summary>

<br>

`pnpm e2e` uses ports 3100 (web) and 4100 (sync) and the database `paperweave`. To run browser
tests at the same time as another run, use another slot: its own ports and its own database.

| Slot | `E2E_WEB_PORT` | `E2E_SYNC_PORT` | Database       |
| ---- | -------------- | --------------- | -------------- |
| A    | 3100 (default) | 4100 (default)  | `paperweave`   |
| B    | 3200           | 4200            | `paperweave_b` |
| C    | 3300           | 4300            | `paperweave_c` |
| D    | 3400           | 4400            | `paperweave_d` |
| E    | 3500           | 4500            | `paperweave_e` |
| F    | 3600           | 4600            | `paperweave_f` |

Start a slot with a fresh database (slot B shown), check that its two ports are free (`ss -ltn`),
and use `--project=e2e` (the `mail-down` project pauses the shared mail container). Tests tagged
`@timing` hold a time to a ceiling and are in the `timing` project, one at a time: run them on
their own, after the others, with `--project=timing`. The test servers start with Pages off
(`PAGES=0`, for the old visual view's specs) unless the run sets `PAGES=1`, which the Pages specs
need.

```bash
docker exec infra-postgres-1 dropdb -U paperweave --if-exists paperweave_b
docker exec infra-postgres-1 createdb -U paperweave paperweave_b
E2E_WEB_PORT=3200 E2E_SYNC_PORT=4200 \
  DATABASE_URL=postgres://paperweave:paperweave@localhost:5432/paperweave_b \
  pnpm exec playwright test tests/e2e/files.spec.ts --project=e2e
```

The object store only accepts uploads from the web ports in `infra/compose.yaml`; after that list
changes, make the container again (`docker compose -f infra/compose.yaml up -d`) for `uploading.spec`
to pass on slots B and C.

</details>

## Documentation

| Read                                                                                           | For                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`docs/spec.md`](docs/spec.md)                                                                 | The specification                                                                                                                                       |
| [`docs/plan.md`](docs/plan.md)                                                                 | The plan                                                                                                                                                |
| [`docs/status.md`](docs/status.md)                                                             | Where things stand and what is next                                                                                                                     |
| [`docs/pdf-edit-mvp.md`](docs/pdf-edit-mvp.md)                                                 | Edit in the PDF: what ships, how to turn it on, its limits                                                                                              |
| [`docs/pdf-edit-spike3.md`](docs/pdf-edit-spike3.md)                                           | Why its marker map is trusted; the earlier spikes are [`pdf-edit-spike.md`](docs/pdf-edit-spike.md) and [`pdf-edit-spike2.md`](docs/pdf-edit-spike2.md) |
| [`docs/settings.md`](docs/settings.md)                                                         | What each service reads from its environment                                                                                                            |
| [`docs/import-matrix.md`](docs/import-matrix.md)                                               | What happens to each kind of paper on import                                                                                                            |
| [`docs/grammar-benchmark.md`](docs/grammar-benchmark.md)                                       | How the spelling and grammar checker does on labelled sentences                                                                                         |
| [`docs/accessibility.md`](docs/accessibility.md)                                               | Accessibility, and what has not been checked                                                                                                            |
| [`docs/restore-drill.md`](docs/restore-drill.md)                                               | Backing up and restoring, and what a drill showed                                                                                                       |
| [`docs/benchmarks.md`](docs/benchmarks.md)                                                     | How long things take                                                                                                                                    |
| [`docs/security-review.md`](docs/security-review.md)                                           | Security: what was reviewed, fixed and left open                                                                                                        |
| [`docs/tectonic-comparison.md`](docs/tectonic-comparison.md)                                   | Tectonic compared with the TeX Live toolchain                                                                                                           |
| [`docs/deploy-server.md`](docs/deploy-server.md)                                               | Deploying on one server: the machine, DNS, mail, backups, alerts, updates                                                                               |
| [`docs/deploy.md`](docs/deploy.md), [`docs/deploy-railway.md`](docs/deploy-railway.md)         | Deploying on Vercel, or on Railway                                                                                                                      |
| [`docs/legal/privacy.md`](docs/legal/privacy.md), [`docs/legal/terms.md`](docs/legal/terms.md) | The privacy policy and the terms of use, as drafts                                                                                                      |
| [`.claude/design/DESIGN.md`](.claude/design/DESIGN.md)                                         | The design direction: every screen as printed matter                                                                                                    |
| [`docs/upstream.md`](docs/upstream.md)                                                         | Faults in the sync library that are worked around here                                                                                                  |

> [!IMPORTANT]
> Accessibility has been checked with an automated audit and by keyboard. Nobody has yet listened
> to it with a screen reader, and only Chromium has been run. [`docs/accessibility.md`](docs/accessibility.md) lists what is not checked.

---

<sub>PaperWeave has no licence file yet, so no licence is granted by this repository.</sub>
