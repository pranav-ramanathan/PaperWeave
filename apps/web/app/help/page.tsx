import type { ReactNode } from 'react';
import { FormPage } from '../../components/form-page';
import Link from '../Go';
import { Wide } from '../Wide';

export const metadata = { title: 'Help' };

const SECTIONS = [
  { id: 'getting-started', title: 'Getting started' },
  { id: 'import-from-overleaf', title: 'Import from Overleaf' },
  { id: 'sharing-and-roles', title: 'Sharing and roles' },
  { id: 'reviews', title: 'Reviews: comments, suggested edits, findings' },
  { id: 'versions', title: 'Versions' },
  { id: 'download', title: 'Download PDF and source' },
  { id: 'ai-assistant', title: 'The AI assistant' },
  { id: 'keyboard-shortcuts', title: 'Keyboard shortcuts' },
  { id: 'supported-browsers', title: 'Supported browsers' },
  { id: 'contact', title: 'Contact' },
] as const;

const SHORTCUTS: readonly { action: string; mac: string; other: string }[] = [
  { action: 'Compile PDF', mac: '⌘S or ⌘↩', other: 'Ctrl+S or Ctrl+Enter' },
  { action: 'Swap Pages and Source views', mac: '⌘⇧L', other: 'Ctrl+Shift+L' },
  { action: 'Show or hide file sidebar', mac: '⌘\\', other: 'Ctrl+\\' },
  { action: 'Show current line in PDF', mac: '⌘⇧↩', other: 'Ctrl+Shift+Enter' },
  { action: 'Find and replace', mac: '⌘F', other: 'Ctrl+F' },
  { action: 'Undo', mac: '⌘Z', other: 'Ctrl+Z' },
  { action: 'Redo', mac: '⌘⇧Z', other: 'Ctrl+Shift+Z or Ctrl+Y' },
  { action: 'Bold', mac: '⌘B', other: 'Ctrl+B' },
  { action: 'Emphasise (italic)', mac: '⌘I', other: 'Ctrl+I' },
  { action: 'Insert heading', mac: '⌘⌥1 (or 2, 3)', other: 'Ctrl+Alt+1 (or Alt+H)' },
  { action: 'Insert equation', mac: '⌘⇧E', other: 'Ctrl+Shift+E (or Alt+=)' },
  { action: 'Insert citation', mac: '⌘⌥K', other: 'Ctrl+Alt+K (or Alt+C)' },
  { action: 'Insert cross-reference', mac: '⌘⌥R', other: 'Ctrl+Alt+R (or Alt+R)' },
  { action: 'Insert footnote', mac: '⌘⌥F', other: 'Ctrl+Alt+F (or Alt+O)' },
  { action: 'Insert figure', mac: '⌘⌥G', other: 'Ctrl+Alt+G (or Alt+G)' },
  { action: 'Insert table', mac: '⌘⌥T', other: 'Ctrl+Alt+T (or Alt+T)' },
  { action: 'Bulleted list', mac: '⌘⇧8', other: 'Ctrl+Shift+8 (or Alt+L)' },
  { action: 'Numbered list', mac: '⌘⇧7', other: 'Ctrl+Shift+7 (or Alt+N)' },
  { action: 'Previous or next page in Pages', mac: '⌘⌥↑ / ⌘⌥↓', other: 'Ctrl+Alt+Up / Down' },
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid gap-2.5 border-t border-border pt-4">
      <h2 id={id} tabIndex={-1}>
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function HelpPage() {
  return (
    <FormPage
      wide
      title="Help"
      back={
        <Link prefetch={false} href="/">
          Open PaperWeave
        </Link>
      }
    >
      <p className="text-muted-foreground">
        How to start, import, write, review, and export LaTeX papers in PaperWeave.
      </p>

      <nav aria-label="On this page" className="grid gap-2 rounded-lg border border-border p-3">
        <p className="text-xs font-semibold text-muted-foreground">On this page</p>
        <ol className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`}>{s.title}</a>
            </li>
          ))}
        </ol>
      </nav>

      <Section id="getting-started" title="Getting started">
        <p>
          Sign in with your email address — PaperWeave emails you a one-time link, so there is no
          password to set. From your papers list, press <strong>New Paper</strong> to start from a
          template (<strong>Blank Article</strong>, <strong>IEEE Conference</strong>, or{' '}
          <strong>AMS Math</strong>) or create an empty paper and add files yourself.
        </p>
        <p>
          Opening a paper takes you straight to its main <code>.tex</code> file. Every editable{' '}
          <code>.tex</code> file can be read and written in two views of the same LaTeX source:
        </p>
        <ul className="report">
          <li>
            <strong>Pages</strong> draws the paper as formatted pages in your document class&rsquo;s
            layout so you can type directly on the page, enter inline maths with <code>$...$</code>,
            type <code>\</code> for commands, and open the compiled PDF from the toolbar.
          </li>
          <li>
            <strong>Source</strong> shows the raw LaTeX beside the compiled PDF, with completion for{' '}
            <code>\cite&#123;</code>, <code>\ref&#123;</code>, and <code>\begin&#123;</code>, build
            errors marked on their lines, and links to jump between the text and the PDF.
          </li>
        </ul>
      </Section>

      <Section id="import-from-overleaf" title="Import from Overleaf">
        <ol className="report">
          <li>
            In Overleaf, open your project, click <strong>Menu</strong> in the top-left corner, and
            under <strong>Download</strong> choose <strong>Source</strong> to save a{' '}
            <code>.zip</code> archive.
          </li>
          <li>
            In PaperWeave, click <strong>New Paper</strong>, choose{' '}
            <strong>Upload Project (ZIP/tar)</strong>, and select that <code>.zip</code> file (
            <code>.tar.gz</code>, <code>.tgz</code>, and <code>.tar</code> archives also work).
            PaperWeave finds the main <code>.tex</code> file and compiler automatically, and keeps
            files you do not edit byte for byte.
          </li>
        </ol>
        <p>Known limits on import:</p>
        <ul className="report">
          <li>
            Packages that call external programs (such as <code>minted</code> or{' '}
            <code>pythontex</code>) do not run: builds compile in an isolated container with shell
            escape off and no network access.
          </li>
          <li>
            Custom <code>latexmkrc</code> files are ignored, and packages not in the TeX Live image
            (such as <code>pstricks</code> and <code>CJKutf8</code>) cannot build a PDF yet.
          </li>
          <li>
            Non-UTF-8 files are kept byte for byte and still compile, but cannot be edited in the
            browser.
          </li>
          <li>
            Overleaf comments, history, and sharing settings are not inside the downloaded{' '}
            <code>.zip</code> and do not transfer.
          </li>
          <li>
            Custom macros, preambles, and environments such as <code>tikzpicture</code>,{' '}
            <code>pgfplots</code>, <code>lstlisting</code>, and <code>algorithm</code> compile as
            usual and are edited as LaTeX in <strong>Source</strong>.
          </li>
        </ul>
      </Section>

      <Section id="sharing-and-roles" title="Sharing and roles">
        <p>
          Press <strong>Share</strong> in the top bar to invite co-authors by email, change roles,
          cancel pending invitations, or transfer ownership. Each person on a paper has one of four
          roles:
        </p>
        <ul className="report">
          <li>
            <strong>Owner</strong> — everything an editor can do, plus managing collaborators,
            changing project settings and AI opt-in, transferring ownership, and deleting the paper.
          </li>
          <li>
            <strong>Editor</strong> — edit files together in real time, compile the PDF, save
            revisions, start and merge versions, export source archives, comment, and accept or
            reject suggested edits.
          </li>
          <li>
            <strong>Reviewer</strong> — read the paper, start and reply to comment threads, and
            propose edits without changing the manuscript directly.
          </li>
          <li>
            <strong>Viewer</strong> — read the files and compiled PDF without editing or commenting.
          </li>
        </ul>
      </Section>

      <Section id="reviews" title="Reviews: comments, suggested edits, findings">
        <p>
          Open <strong>Review</strong> in the top bar (or select text in the editor) to work through
          feedback in the right-hand drawer:
        </p>
        <ul className="report">
          <li>
            <strong>Comments</strong> — discussion threads anchored to a passage in the text, with
            replies and resolution.
          </li>
          <li>
            <strong>Suggested edits</strong> — proposed wording changes shown as a before-and-after
            diff with a reason. Proposals that change numbers, units, negations, certainty,
            causation, scope, or citations are flagged before an owner or editor accepts or rejects
            them.
          </li>
          <li>
            <strong>Findings</strong> — spelling and grammar checks under <strong>Language</strong>{' '}
            (checked on PaperWeave&rsquo;s own LanguageTool service, never sent to a third party),
            alongside optional model critique findings when the owner has enabled AI assistance.
          </li>
        </ul>
      </Section>

      <Section id="versions" title="Versions">
        <p>
          Open <strong>History</strong> (or <strong>Menu → History</strong>) to save named revisions
          of your paper and compare any two revisions side by side.
        </p>
        <p>
          From any revision, owners and editors can start a <strong>version</strong> — a linked copy
          of the paper (up to 10 per paper) for trying a restructuring or preparing a venue-specific
          cut. Use the <strong>Version</strong> menu in the top bar to switch between{' '}
          <code>main</code> and another version, bring a version up to date from <code>main</code>,
          or merge it back into <code>main</code>.
        </p>
      </Section>

      <Section id="download" title="Download PDF and source">
        <p>
          Open <strong>Menu</strong> in the top-left corner of the editor (or use the download
          button on the PDF toolbar):
        </p>
        <ul className="report">
          <li>
            <strong>Download PDF</strong> saves the latest compiled PDF.
          </li>
          <li>
            <strong>Download Source ZIP</strong> exports all project files for owners and editors,
            ready for journal upload, arXiv, or local TeX builds.
          </li>
          <li>
            <strong>Download ZIP with review data</strong> includes comments and proposed changes
            with the source files.
          </li>
          <li>
            <strong>Check before submitting</strong> checks for missing files, undefined labels,
            unresolved citations, compiler warnings, and stale charts, and gives you a matching ZIP
            and PDF from the same revision.
          </li>
        </ul>
      </Section>

      <Section id="ai-assistant" title="The AI assistant">
        <p>
          The AI assistant is <strong>off by default</strong> on every paper. No manuscript text,
          outline, or bibliography leaves PaperWeave unless the paper&rsquo;s owner turns on{' '}
          <strong>AI writing assistance</strong> in <strong>Menu → Settings</strong>.
        </p>
        <p>
          When turned on, only the passage you ask about (plus any active compile error, and the
          paper&rsquo;s outline and bibliography keys if you leave that box ticked) is sent — to
          Anthropic, or to your own connected account. The assistant never changes your files on its
          own: every edit it suggests is shown as a diff card, flagged if it alters a claim, and
          waits for you to send it to <strong>Proposed Changes</strong>, insert it, or ignore it.
        </p>
      </Section>

      <Section id="keyboard-shortcuts" title="Keyboard shortcuts">
        <Wide label="Keyboard shortcuts">
          <table>
            <thead>
              <tr>
                <th scope="col">Action</th>
                <th scope="col">macOS</th>
                <th scope="col">Windows and Linux</th>
              </tr>
            </thead>
            <tbody>
              {SHORTCUTS.map((row) => (
                <tr key={row.action}>
                  <th scope="row" className="font-normal">
                    {row.action}
                  </th>
                  <td>
                    <code>{row.mac}</code>
                  </td>
                  <td>
                    <code>{row.other}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Wide>
      </Section>

      <Section id="supported-browsers" title="Supported browsers">
        <p>
          Current desktop versions of <strong>Chrome</strong> and <strong>Edge</strong> are tested
          automatically. <strong>Firefox</strong> and <strong>Safari</strong> should work too,
          though they are not tested yet.
        </p>
      </Section>

      <Section id="contact" title="Contact">
        <p>
          For questions, bug reports, or help importing a paper, email{' '}
          <a href="mailto:support@paperweave.tech">support@paperweave.tech</a>.
        </p>
      </Section>
    </FormPage>
  );
}
