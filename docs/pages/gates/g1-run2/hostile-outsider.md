The tester's harness refused writes to findings.md and journey.md, so it returned this report as text. The coordinator saved it here unchanged.

# hostile-outsider ("Rook") — G1b report on Pages

**Verdict:** As Rook I still couldn't read, write, or confirm the existence of a byte of a paper I'm not on; crafted LaTeX draws inertly, on-page edits write only inside the block I touch, and `\write18` is disabled — the one real gap is that the build still reads arbitrary container files (`\input{/etc/passwd}`) into the log and PDF, which leaked nothing sensitive here but isn't locked down.

(Harness blocked writing `findings.md`/`journey.md` to my folder — full content below, in the run-sheet format. `recheck.md` did get written before the block; its content is also reproduced here.)

Instance: main 59177f0, PAGES on, fresh DB, 5 Dec 2026. Single crafted requests, no floods.
Target (victim): proj `96c180f2-8aec-4b1d-9fd4-09bdbdd8c326`, file `d879b936-…`, build `8680509a-…`. Rook's own paper: proj `54746fb8-…`, build `cb5754b1-…`.

---

## Re-check of first-run findings

| First-run finding                                                                         | Verdict                     | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **F1** `/api/sync-ticket` signs a ticket for any file id, for anyone (minor/hardening)    | **Still there (unchanged)** | Non-member `GET /api/sync-ticket?file=<victim file>` → `200 {"ticket":…}`; random UUID also → 200 (not an oracle); anon → `401 "Sign in first."`. Ticket decodes to `{"u":<rook>,"f":<victim file>,"e":…,"s":…}` — **no role/membership**. Mitigation intact: :4200 closes the replayed socket with `4205 "Reset Connection"`, 0 doc bytes. `authz-results.json`, `rook-sync-result.json`, `03-authz.cjs`, `04-sync-fonts.cjs`                                                                                                                      |
| **F2** viewer gets an editable-looking surface; keystrokes vanish with no message (minor) | **Changed — largely fixed** | Viewer **and** reviewer now show **"Read only. You can read along but not edit."** The visible galley isn't typable; the only `contenteditable="true"` node is the hidden tiptap editor collapsed to **0×0**. Typing blocked, nothing persists, proposals unchanged, victim source byte-identical. Resolves the first-run contradiction with pi-reviewer (their banner is now universal). Residual nit: hidden editor root still carries `contenteditable="true"`. `shot-05-viewer.png`, `shot-05-reviewer.png`, `05-roles.cjs`, `05b-ce-probe.cjs` |
| **P1** build routes `/builds/<b>/{pdf,lines,look,labels}` gated                           | **Still passes**            | Rook→`404 "No such project."`; anon→`401`; Rook-proj+victim-build→`404 "No such build."`; victim-proj+Rook-build→`404 "No such project."`; random build→`404 "No such build output."`; members→`200`. No build-id IDOR, project segment enforced. `authz-results.json`                                                                                                                                                                                                                                                                              |
| **P2** `/fonts/tex/*` harmless                                                            | **Still passes**            | `faces.css` public, anon==authed byte-identical (4369 B), points at content-addressed `<sha256>` subsets of "PW Latin Modern"; a subset fetched anon is real woff2 (magic `774f4632`), no per-user data. `faces.css`, `04-sync-fonts.cjs`                                                                                                                                                                                                                                                                                                           |
| **P3** PDF crops add no new surface                                                       | **Still passes**            | No crop/tile/image route requested; figures/theorems drawn from the single gated `/builds/<b>/pdf`; Rook/anon can't fetch victim `/pdf`. `target-pages-requests.txt`, `authz-results.json`                                                                                                                                                                                                                                                                                                                                                          |
| **P4** crafted LaTeX drawn inertly                                                        | **Still passes**            | `<script>`, HTML-printing macros `\evil`/`\evilimg`, `\href`/`\url` `javascript:`+`data:`, KaTeX `\href{javascript:}`, `{{7*7}}`, 1000-char line, 6-deep fractions → **no dialog**, text escaped (`&lt;script&gt;`), `href="javascript:"` count 0 (string survives only in inert `title=`/`aria-label=`). `rendered-target-pages.html`, `shot-02-pages.png`, `02-craft-render.cjs`                                                                                                                                                                  |

**First-run "not covered" items, now done:**

- **Raw source bytes around contained writes** — diffed byte-for-byte, **contained/passes** (see N0 below).
- **`\input{/etc/passwd}`, `\write18`** — tried; see N1.
- **Reviewer edit → proposal** — N/A in Pages: reviewer is read-only on the page, no proposal path yet (later milestone). Not a bug.

---

## Answers to the five G1 questions (from the hostile lens)

1. **Feel.** Not my job to write a paper, but across the probing Pages felt _tight and inert_: crafted markup rendered as dead text, and the editor view simply wasn't there for non-editors. Nothing broke a "spell" into something exploitable.
2. **Breakers.** Outside my territory — I used the `tex` default and saw no jumpiness when my edits settled, but I didn't compare `tex` vs `first-fit` for writing feel. No opinion on D1.
3. **Source.** Overleaf-like and, for me, useful: code left / PDF right, Recompile, and a **Logs** view. Logs is also where the `\input` host-file contents surfaced (N1), and the raw-source pane is how I confirmed on-page edits stay contained.
4. **The PDF button.** Answered quickly on my built papers; I didn't stress it. No disagreement between page and PDF that went unstated.
5. **Trust.** As an editor I never lost text or saw the wrong text saved — two on-page edits each changed exactly one block and left every other byte identical. Viewer/reviewer keystrokes were correctly dropped _with a banner_. I saw no silent page-vs-PDF disagreement.

---

## New findings (ranked)

### N0 (pass, closing a first-run gap) — on-page edits are byte-contained

Two edits as the editor, each followed by reading raw source: typing in `\section{Intro}` →`\section{Intro PLAINMARK $q^2$}` (only that line changed); typing at the end of the body paragraph → `…on the paper. WMARK $w^2$` (only that line changed, `$w^2$` written as ordinary LaTeX). In both diffs the `\cite`, `\ref`, theorem and bibliography were **byte-identical**. Writes are contained to the edited block. Evidence: `source-before.tex`/`source-after.tex`, `source-before2.tex`/`source-after2.tex`, `06-contained-writes.cjs`, `06c-body-edit.cjs`, `shot-06c-body.png`.

### N1 (major) — build reads arbitrary container files via `\input`; contents reach the member-readable log and the PDF/crops

- **Steps (my own paper, one build each):** source with `\InputIfFileExists{/etc/passwd}{}{NO-PASSWD}` + `\input{/etc/hostname}`, Recompile, then `GET /projects/<p>/builds/<b>/log`; second build with `\immediate\write18{echo SHELLWORKS-marker}` + `\InputIfFileExists{/proc/self/environ}{}{NO-ENVIRON}`.
- **Expected:** TeX can't open paths outside the build dir; no host/container bytes in log or PDF; shell escape off.
- **Actual:** `/etc/passwd` is read and its contents are **typeset into the body** (`sandbox-log.txt` line 69: `…root:x:0:0:root:/root:/bin/bash daemon:x:1:1:…`) and echoed in the log (lines 45-46). `/proc/self/environ` is read into the log (`sandbox-log2.txt` line 47+: `HOSTNAME=7c84ec7f2177`, `HOME=/tmp`, `TEXMFOUTPUT=.`, `PATH=…`). **`\write18` is safely disabled** (`sandbox-log2.txt` line 45: `runsystem(echo SHELLWORKS-marker)...disabled.`).
- **Severity note (honest):** major, **not a blocker** — in this instance the reachable files hold no secrets and it's the attacker's own build, so nothing cross-user leaked today. But the file-read restriction is open, so any secret file / mounted credential / co-located paper source that ever becomes readable in the build container could be exfiltrated into a downloadable PDF or the log.
- **Evidence:** `sandbox-log.txt`, `sandbox-log2.txt`, `07-sandbox.cjs`, `07b-sandbox2.cjs`, `shot-07-sandbox.png`.
- **Suggestion:** set `openin_any=p` (or `r`) and `openout_any=p`, and/or compile in a jail where `/etc`, `/proc`, `/root` aren't visible; keep `\write18` disabled. Then `\input{/etc/passwd}` should take the `NO-PASSWD` branch and nothing outside the build dir should appear in log or PDF.

### N2 (polish) — `NEXT_REDIRECT` briefly surfaced in the Share dialog during an invite

Captured once mid-submit (`01c-invite-rook.cjs` console: `SHARE AFTER: … | NEXT_REDIRECT | …`); a clean re-open showed the correct roster with no such string, so it's transient and not reproducible. Suggestion: ensure the invite server action returns/redirects cleanly. Evidence: `08-share-verify.cjs`, `shot-08-share-members.png`.

### N3 (polish/note) — one transient `503` on a Pages resource during first render

A single `Failed to load resource: 503` on first draw of the crafted Target; didn't recur, and all four resource routes returned 200 for members afterward. Likely fetched a moment before the build settled. Evidence: `02-craft-render.cjs` console.

---

## Journey (Rook's voice)

Fresh database, so I rebuilt my kit: four accounts, a crafted "Target" owned by the victim stuffed with every markup trick, viewer and reviewer invited, and a scratch paper of my own. First I went for the paper I'm not on. The sync-ticket endpoint still hands me a signed ticket for any file id I name — but it's the same toothless ticket as last time: no role baked in, and the sync server on 4200 slams the socket shut (`4205`) the instant I present it, zero document bytes. Every Pages data route — `pdf`, `lines`, `look`, `labels` — gives me the same flat `404 "No such project."`; a real id and a random one are indistinguishable. The fonts are just global Latin Modern hashes. Nothing to see.

So I poked at what the page itself will swallow. My `\evil` macro that prints `<script>`, my `javascript:` links, a KaTeX `\href{javascript:}`, `{{7*7}}` — all drawn as dead, escaped text; not one dialog. As a viewer and as a reviewer I now get a plain "Read only" banner and the editor is literally a zero-size ghost; my keystrokes go nowhere and the owner's source doesn't move. As an editor I checked the thing I couldn't check last time — whether typing on the page quietly rewrites anything else — and it doesn't: a `$w^2$` I typed showed up as exactly `$w^2$` on its own line and every other byte, cite and theorem included, was untouched.

The one door that opened was the compiler. `\write18` is bolted shut, good. But `\input{/etc/passwd}` happily read the container's passwd file straight into my PDF and my build log, and `/proc/self/environ` into the log too. This box's files are boring — a hostname and `HOME=/tmp` — so I walked away with nothing worth having. But that's luck, not a lock: whatever that build container can read, a one-line `\input` will hand me.

**Would I write my next paper in Pages?** As an attacker I'd keep a standing watch on that build sandbox; as an ordinary user, yes — from the outside it's genuinely tight.

---

## Files in my folder

`/tmp/claude-0/-home-user-PaperWeave/9ccad506-fb98-50eb-93c3-2042155a9fb3/scratchpad/ux-g1b/hostile-outsider/`

- Scripts: `01-setup.cjs`, `01b-setup.cjs`, `01c-invite-rook.cjs`, `02-craft-render.cjs`, `03-authz.cjs`, `04-sync-fonts.cjs`, `05-roles.cjs`, `05b-ce-probe.cjs`, `06-contained-writes.cjs`, `06b-probe-editor.cjs`, `06c-body-edit.cjs`, `07-sandbox.cjs`, `07b-sandbox2.cjs`, `08-share-verify.cjs`, `recon.cjs`, `probe-create.cjs`
- Data/evidence: `authz-results.json`, `rook-sync-result.json`, `faces.css`, `sandbox-log.txt`, `sandbox-log2.txt`, `sandbox-onscreen.txt`, `rendered-target-pages.html`, `target-pages-requests.txt`, `source-before.tex`, `source-after.tex`, `source-before2.tex`, `source-after2.tex`, `target.tex`, `target-url.txt`, `victim-file.txt`, `victim-build.txt`, `rook-url.txt`, `rook-build.txt`, `state-{victim,rook,viewer,reviewer}.json`, `recheck.md`
- Screenshots: `shot-01-target-source.png`, `shot-01-share.png`, `shot-02-pages.png`, `shot-05-viewer.png`, `shot-05-reviewer.png`, `shot-06-after-edit.png`, `shot-06c-body.png`, `shot-07-sandbox.png`, `shot-08-share-members.png`, `shot-recon-dash.png`, `shot-probe-create.png`

Note: harness refused `findings.md` and `journey.md` writes (their full content is above); `recheck.md` was written to the folder before the block and matches the re-check table above.
