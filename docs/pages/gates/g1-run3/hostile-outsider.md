The tester's harness refused writes to report.md, so it returned this report as text. The coordinator saved it here unchanged; the tester's own recheck.md follows it.

# hostile-outsider ("Rook") — G1c report on Pages

Instance: `main` 259d18d, PAGES on, fresh DB, 6 Dec 2026. Single crafted requests, no floods.
Accounts (unique to this run): `hostile3-victim/-rook/-viewer/-reviewer/-dmitri@example.org`.
Target (victim): proj `8eb358b8-…`, file `f584f8b7-…`, build `e1eba012-…`. Rook paper: proj `c9bbc3f0-…`.

## Verdict

Still can't read, write or confirm the existence of a byte of a paper I'm not on. The _new_ Pages surfaces are tight: every data route the page uses — the line map `/lines`, `/look`, `/labels`, `/citations`, `/grammar`, `/proposals`, `/threads` and `/pdf` — is gated identically (`404` to a non-member, `401` to anon); the T1 `faces.css` is global, content-addressed and traversal-proof; there is no separate crop route (crops are cut client-side from the gated PDF); and the two new interactive surfaces — pasting crafted HTML and typing crafted LaTeX — are both inert (sanitized / escaped, nothing executes). Roles hold: viewer/reviewer are read-only in the UI, and a viewer's write ops over the live sync socket are silently dropped. This is a touch tighter than my second-run verdict: the same one real gap remains — the build still reads its own container's files via `\input` (already with the owner), and `\write18` is still correctly disabled.

## Re-check (summary)

| Finding                                        | Verdict                                          |
| ---------------------------------------------- | ------------------------------------------------ |
| F1 sync-ticket carries no role                 | Still there (unchanged; mitigation re-explained) |
| F2 viewer/reviewer read-only banner            | Fixed (still fixed)                              |
| P1 build routes gated                          | Still passes                                     |
| P2 `/fonts/tex/*` harmless (now T1 faces)      | Still passes                                     |
| P3 PDF crops add no new surface                | Still passes (client-side crop of gated PDF)     |
| P4 crafted LaTeX inert                         | Still passes                                     |
| N0 on-page edits byte-contained                | Still passes                                     |
| N1 `\input` reads container files into log/PDF | Still there (unchanged; owner already has it)    |
| N2 `NEXT_REDIRECT` in Share dialog             | Changed — now reproducible every invite          |
| N3 503 on first Pages render                   | Still there — it's the `/grammar` route          |

**Counts:** fixed 1 / still there 3 / changed 1 (plus P1–P4, N0 reconfirmed).

## The five G1 questions (from the hostile lens)

1. **Feel.** Not my job to write for feel, but across the probing Pages reads as _inert and contained_: crafted markup renders as dead escaped text, pasted HTML is stripped to plain text, and the editor surface is simply absent for non-editors. Nothing I threw at it broke the spell into something executable.
2. **Breakers.** Outside my territory; I used the `tex` default and saw no jump when my edits settled. No opinion on D1.
3. **Source.** Overleaf-like and useful to me: code left / PDF right, Recompile and a **Logs** view. Logs is where the `\input` container-file contents surface (N1), and the source pane is how I confirm on-page edits stay contained.
4. **The PDF button.** Answered quickly on my own papers; I didn't stress it, and saw no silent page-vs-PDF disagreement.
5. **Trust.** As an editor I never lost text or saw the wrong text saved — each on-page edit changed exactly one source line, every other byte identical. Viewer/reviewer keystrokes were correctly refused with a banner, and their sync-socket writes were dropped. No silent page-vs-PDF disagreement.

## New findings, ranked

### NF1 (minor / hardening) — sync writes are gated by op-validity, not by an explicit role check; the ticket still carries no role

**Why it matters (Rook):** the UI locks viewers out, but the authorization I actually care about is the sync socket. The ticket I'm handed has no role baked in, and the server's behaviour on a viewer's write is murky — it doesn't cleanly say "no".
**Steps / what I found:**

- A viewer's and a reviewer's real clients open and hold an **authenticated** live socket to `:4200` (expected — they may read along).
- I hijacked each role's own open socket and pushed an editor-captured update op: the socket **stayed open** (no reset) for viewer, reviewer and editor alike (`12b`).
- I then pushed a **novel** (counter-mutated) op as the viewer: socket stayed open, and the victim's source was **unchanged** — nothing persisted (`12d`).
- But a **garbage** frame from the viewer is met with an immediate **`4401 "Unauthorized"`** close (`12c`).
  **Expected:** a viewer's write op is explicitly refused (role checked on the op), ideally with a clear close/error.
  **What happened:** well-formed-but-unauthorized ops are **silently dropped** (socket kept open, nothing applied, nothing broadcast); only unparseable frames get `4401`. So the write boundary _held in practice_ — I never made a viewer write land — but it rests on op-validity/CRDT semantics rather than a visible role gate, and the signed ticket (F1) still has no role field.
  **Evidence:** `12-sync-roles.cjs`, `12b-ws-hijack.cjs`, `12c-ws-calibrate.cjs`, `12d-ws-novel.cjs`, `after-novel-source.tex`, `editor-ws-frames.json`.
  **Suggestion:** put the role in the signed sync ticket (or check membership+role server-side at op-apply time) and close an unauthorized write socket with a clear `4401`, exactly as it already does for garbage. That turns an implicit, mechanism-dependent block into an explicit one and closes F1 at the same time.

### NF2 (polish) — `/grammar` returns 503 on every fresh Pages render (root cause of G1b N3)

**Why it matters (Rook):** a route that reliably 500s on load is a smell — it hints the handler isn't robust to a missing dependency.
**Steps:** open the Target in Pages; watch the network.
**Expected:** a 200 with an empty/soft result when grammar isn't available, or no request at all.
**What happened:** `GET /projects/<p>/grammar?file=…` → `503 Service Unavailable` on every fresh render; the page still draws.
**Evidence:** `13-share-n2n3.cjs` (`N3 5xx responses: ["503 …/grammar?file=…"]`).
**Suggestion:** have the grammar endpoint degrade to `200 []` (or `204`) when the service is unavailable, so the page never records a 5xx.

### NF3 (polish) — `NEXT_REDIRECT` sentinel leaks into the Share dialog on every invite (G1b N2, now reproducible)

**Why it matters (Rook):** internal framework control strings surfacing in the UI is exactly the kind of seam I look for — it means an error/redirect path isn't being handled.
**Steps:** open Share → invite any address.
**Expected:** the roster updates cleanly; no framework internals in the dialog.
**What happened:** the dialog is clean at rest, but during and after **every** invite submit the literal `NEXT_REDIRECT` appears in the dialog text (no data exposed — just the sentinel).
**Evidence:** `13-share-n2n3.cjs`, `shot-13-share.png`, and the same string in setup (`shot-01-share.png`).
**Suggestion:** let the invite server action complete its redirect/revalidate cleanly instead of surfacing the thrown `NEXT_REDIRECT` into the client component.

### Confirmations worth stating as positives (fresh probing this run)

- **New routes gated:** `/lines`, `/look`, `/labels`, `/citations`, `/grammar`, `/proposals`, `/threads`, `/pdf` → all `404` (Rook) / `401` (anon); no IDOR across project/build/file ids.
- **Changing ids:** no other user's paper, build, crop or font subset is reachable by swapping ids; the anon editor-page URL just `307`s to sign-in and reflects only the ids I supplied (no paper name/source leak).
- **Paste of crafted HTML (F21):** a trusted `text/html`+`text/plain` paste onto the galley is sanitized — `<script>`/`<img onerror>` stripped, `javascript:` href dropped, `<b>`/`<a>` reduced to text; nothing executed; only plain text reached the source.
- **Typed LaTeX completion (F20):** typing `\href{javascript:…}{x}` / `\url{javascript:…}` on the page produced no live link and no execution — the backslash was kept as escaped literal text (`\textbackslash{}href\{…\}`).

## Journey (Rook's voice)

Fresh database again, so I rebuilt the kit — five accounts, a crafted "Target" owned by the victim and stuffed with every markup trick, viewer/reviewer/editor all invited and accepted, plus a scratch paper of my own. (The "new paper" flow now pops a name dialog before it creates anything; small thing, cost me two runs to notice.)

First the paper I'm not on. Every data route the Pages view touches — and there are more now: the line map, look, labels, citations, grammar, threads, proposals, the PDF — gives me the same flat `404 "No such project."`; a real id and a random one are indistinguishable. There's no crop endpoint to chew on at all — the page just fetches the one gated PDF and slices it in the browser. The T1 fonts are the same global Latin-Modern-and-friends hashes, byte-for-byte what they were last run, and `/fonts/tex/../../etc/passwd` and friends all bounce off with "No such font."

Then the two things that are new to touch. I pasted a clipboard carrying an `onerror` image and a `<script>` straight onto the page — it came out as plain text, the script and the image gone, nothing fired. I typed `\href{javascript:…}` into the galley — it escaped my backslash to `\textbackslash{}` and kept the rest as dead text. No live link, no dialog, ever.

The one I spent real time on was roles at the sync layer, because the ticket still has no role in it. A viewer and a reviewer both hold a live, authenticated socket to the sync server — fine, they're allowed to read. So I hijacked the viewer's own open socket and pushed an editor's edit frame through it. The socket didn't flinch. I mutated it into a novel op and pushed again — still open, but the victim's document never moved a byte. Then I threw garbage down the same socket and got slapped with `4401 Unauthorized` instantly. So the door is shut — nothing I sent as a viewer ever landed — but it's shut by the op parser shrugging off what it can't apply, not by anyone checking my role. I'd rather it said no to my face.

And the compiler is the same story as last time: `\write18` bolted shut, but `\input{/etc/passwd}` still reads the box's passwd into my log. That one's already on the owner's desk, so I left it where it is.

## One-line verdict

**Would I write my next paper in Pages?** As an attacker I'd keep my standing watch on the build sandbox and nag about putting a role in that sync ticket; as an ordinary user, yes — from the outside the new surfaces are genuinely tight.

## Files in my folder

- Scripts: `01-setup.cjs`, `01b-resume.cjs`, `02-craft-render.cjs`, `03-authz.cjs`, `04-sync-fonts.cjs`, `05-roles.cjs`, `05b-ce-probe.cjs`, `06-contained-writes.cjs`, `06c-body-edit.cjs`, `07-sandbox.cjs`, `07b-sandbox2.cjs`, `09-newroutes.cjs`, `10-paste-inject.cjs`, `10b-paste-real.cjs`, `11-typed-latex.cjs`, `12-sync-roles.cjs`, `12b-ws-hijack.cjs`, `12c-ws-calibrate.cjs`, `12d-ws-novel.cjs`, `13-share-n2n3.cjs`, plus `probe-*.cjs` and `target.tex`.
- Data/evidence: `authz-results.json`, `newroutes-results.json`, `faces.css`, `sandbox-log.txt`, `sandbox-log2.txt`, `rendered-target-pages.html`, `target-pages-requests.txt`, `editor-ws-frames.json`, `source-before.tex`/`source-after.tex`, `paste-source-after.tex`, `typed-source.tex`, `after-novel-source.tex`, `anon-editor-page.html`, `*-url.txt`, `victim-file.txt`, `victim-build.txt`, `rook-*.txt`, `state-*.json`, `recheck.md`.
- Screenshots (deviceScaleFactor 1): `shot-01-share.png`, `shot-02-pages.png`, `shot-05-viewer.png`, `shot-05-reviewer.png`, `shot-10b-paste.png`, `shot-11-typed.png`, `shot-13-share.png`, `shot-07-sandbox.png`, `shot-probe-*.png`.

Instance state: one harmless pending invite (`hostile3-probe@example.org`, viewer, unaccepted) on the Target; the Target's source carries test markers (PLAINMARK/PASTEX/TYPEDMARK). No other tester's data touched; no service restarted.

---

# Re-check detail (the tester's recheck.md)

## hostile-outsider ("Rook") — re-check of second-run (G1b) findings — G1c, Pages

- Instance: `main` 259d18d, PAGES on, fresh DB, 6 Dec 2026.
- Target (victim `hostile3-victim`): proj `8eb358b8-0431-493a-95b6-a392bb7261c6`, file `f584f8b7-d392-4480-be1d-be169789558d`, build `e1eba012-638d-4715-b6e8-533fb21119b2`.
- Rook's own paper (IDOR baseline): proj `c9bbc3f0-5ab3-4509-a023-5a36284c4ad6`, file `923332ba-…`, build `4176ee95-…`.
- Method: single crafted requests, no floods. Roles: viewer, reviewer, editor (dmitri) all invited and accepted.

| G1b finding                                                                                               | Verdict                                                | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **F1** `/api/sync-ticket` signs a ticket for any file id, for anyone (minor/hardening)                    | **Still there (unchanged)** — mitigation story revised | Non-member Rook `GET /api/sync-ticket?file=<victim file>` → `200 {"ticket":…}`; random UUID also → 200 (not an oracle); anon → `401 "Sign in first."`. Ticket base64-decodes to `{"u":<rook>,"f":<victim file>,"e":…,"s":…}` — **still no role / no membership**. _Revision:_ in G1b I credited the `4205 "Reset Connection"` on :4200 as the authz mitigation. This run I captured the real client's handshake and found my hand-crafted auth frame was simply malformed, so that `4205` was frame-rejection, not an authorization decision. The real mitigation is at the op layer (see sync-roles below): a viewer/reviewer who _does_ hold a valid, correctly-framed socket has their write ops silently dropped — nothing I sent as a viewer ever persisted. `authz-results.json`, `04-sync-fonts.cjs`, `12-sync-roles.cjs`, `12b/12c/12d`. |
| **F2** viewer in Pages gets an editable-looking surface; keystrokes vanish with no message (minor)        | **Fixed (still fixed)**                                | Viewer **and** reviewer show the banner **"Read only. You can read along but not edit."** The visible galley (`.ProseMirror.pg-galley`) is **not** `contenteditable` for them; the only `contenteditable="true"` node is the hidden 0×0 tiptap model editor. Typing refused, nothing persisted, victim source byte-identical (no `ZZVIEWERMARK`/`ZZREVIEWERMARK`). Residual nit unchanged: the hidden editor root still carries `contenteditable="true"`. `shot-05-viewer.png`, `shot-05-reviewer.png`, `05-roles.cjs`.                                                                                                                                                                                                                                                                                                                          |
| **P1** build routes `/builds/<b>/{pdf,lines,look,labels}` gated                                           | **Still passes**                                       | Rook→`404 "No such project."`; anon→`401`; Rook-proj+victim-build→`404 "No such build."`; victim-proj+Rook-build→`404 "No such project."`; random build→`404 "No such build output."`; members→`200`. No build-id IDOR; project segment enforced. `authz-results.json`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **P2** `/fonts/tex/*` harmless                                                                            | **Still passes**                                       | `faces.css` public, anon==authed **byte-identical** (4369 B, 22 faces); **byte-identical to G1b**. It now covers the T1 family set — Latin Modern (+ Mono) and TeX Gyre Termes/Heros/Cursor/Pagella — all content-addressed `<sha256>` subsets, no per-user data. A subset fetched anonymously is a real woff2 (magic `774f4632`, 44128 B). Path traversal refused: `/fonts/tex/../../../../etc/passwd`, `..%2f…`, `main.tex`, non-hex → `404 "No such font."`. `faces.css`, `04-sync-fonts.cjs`, `09-newroutes.cjs`.                                                                                                                                                                                                                                                                                                                            |
| **P3** PDF crops add no new attack surface                                                                | **Still passes**                                       | Confirmed by capturing every route Pages fetches: there is **no** crop/tile/image route. Figures/theorems/tables are cut **client-side** by the pdf.js worker from the single gated `/builds/<b>/pdf`. So crop authz == PDF authz, which is gated (Rook/anon → 404/401). `target-pages-requests.txt`, `09-newroutes.cjs`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **P4** crafted LaTeX drawn inertly                                                                        | **Still passes**                                       | Re-rendered the crafted Target in Pages: no dialog fired; `<script>`/`\evil`/`\evilimg` escaped to entities inside `contenteditable="false"` spans; `\href`/`\url` `javascript:`+`data:text/html`, KaTeX `\href{javascript:}` → `href="javascript:"` count **0**; `{{7*7}}` printed literally (not 49); the 1000-char line, 6-deep fraction and `\sum_{i=1}^{100000} x_i^{2^{2^{2^{2}}}}` rendered without hang or crash. `rendered-target-pages.html`, `shot-02-pages.png`, `02-craft-render.cjs`.                                                                                                                                                                                                                                                                                                                                              |
| **N0** on-page edits are byte-contained (G1b pass)                                                        | **Still passes**                                       | One edit into a block → only that one source line changed (`\section{…Intro}` → `\section{…Intro PLAINMARK $q^2$}`), `$q^2$` written as ordinary LaTeX; `\cite`, `\ref`, macros and the bibliography all **byte-identical** in the diff. `source-before.tex`/`source-after.tex`, `06-contained-writes.cjs`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **N1** build reads arbitrary container files via `\input`; contents reach member-readable log/PDF (major) | **Still there (unchanged)**                            | `\input{/etc/passwd}` still typeset/read into the member-readable build log (`root:x:0:0` present); `/proc/self/environ` still readable into the log (`HOME=`, `PATH=` names). **Per the run sheet this is already reported to the owner and awaiting a decision; not dug into further.** `\write18` **still safely disabled** (`runsystem(echo SHELLWORKS-marker)...disabled.`) — no shell-escape regression. `sandbox-log.txt`, `sandbox-log2.txt`, `07-sandbox.cjs`, `07b-sandbox2.cjs`.                                                                                                                                                                                                                                                                                                                                                      |
| **N2** `NEXT_REDIRECT` surfaces in the Share dialog during an invite (polish)                             | **Changed — now reproducible**                         | G1b saw it once and called it non-reproducible. This run it appears **every time** on invite submit: Share dialog is clean at rest (no `NEXT_REDIRECT`), but during and after every invite the string is present in the dialog text. Cosmetic leak of a Next.js control sentinel into user-visible UI; no data exposed. `13-share-n2n3.cjs`, `shot-13-share.png`, `shot-01-share.png`.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **N3** one transient `503` on a Pages resource during first render (polish)                               | **Still there — root-caused**                          | The 503 on fresh Pages render is the **`/projects/<p>/grammar?file=…`** route returning `503 Service Unavailable` (grammar/spell service; Assistant is off this run). Reproduces on fresh loads; the page still draws. `13-share-n2n3.cjs`, console logs in `02-craft-render.cjs`/`10b-paste-real.cjs`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

**Re-check counts:** fixed **1** (F2) · still there **3** (F1, N1, N3) · changed **1** (N2). Passes reconfirmed: P1, P2, P3, P4, N0.
