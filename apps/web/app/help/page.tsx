import type { ReactNode } from 'react';
import { PublicSheet } from '../landing/PublicSheet';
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
  // The number the contents give this section. Not read out: the section's name is its words.
  const number = SECTIONS.findIndex((s) => s.id === id) + 1;
  return (
    <section aria-labelledby={id}>
      <h2 id={id} tabIndex={-1}>
        <span className="doc-number" aria-hidden="true">
          {number}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function HelpPage() {
  return (
    <PublicSheet>
      <h1 className="sheet-title">Help</h1>
      <p className="doc-lede">
        How to start, import, write, review, and export LaTeX papers in PaperWeave.
      </p>

      {/* The contents, as \tableofcontents sets them: leaders from each entry to its number. */}
      <nav aria-label="On this page" className="doc-contents">
        <ol>
          {SECTIONS.map((s, i) => (
            <li key={s.id}>
              <a href={`#${s.id}`}>{s.title}</a>
              <span className="leaders" aria-hidden="true" />
              <span className="figures" aria-hidden="true">
                {i + 1}
              </span>
            </li>
          ))}
        </ol>
      </nav>

      <Section id="getting-started" title="Getting started">
        <p>
          Sign in with your email address, in either of two ways. PaperWeave can email you a
          one-time link and code each time, with no password to set. Or you can create an account
          with a password: we email you a link to confirm the address, and you enter the password on
          that page to finish. From your papers list, press <strong>New Paper</strong> to start from
          a template (<strong>Blank Article</strong>, <strong>IEEE Conference</strong>, or{' '}
          <strong>AMS Math</strong>) or create an empty paper and add files yourself.
        </p>
        <p>
          A paper opens at its main file if it is editable, otherwise at another editable file. An
          empty paper opens in the overview. You can usually switch between two views of a{' '}
          <code>.tex</code> file. Some files, such as imported preamble files, open only in{' '}
          <strong>Source</strong>.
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
            PaperWeave tries to detect the main <code>.tex</code> file and compiler and keeps files
            you do not edit byte for byte.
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
            Non-UTF-8 files are kept byte for byte. You cannot edit them in the browser. Whether
            they compile depends on the encoding and compiler.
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
          Owners can press <strong>Share</strong> in the top bar to invite co-authors by email,
          change roles, cancel pending invitations, or transfer ownership. Each person on a paper
          has one of four roles:
        </p>
        <ul className="report">
          <li>
            <strong>Owner</strong>: everything an editor can do, plus managing collaborators,
            renaming the paper and controlling AI access, transferring ownership, and deleting the
            paper.
          </li>
          <li>
            <strong>Editor</strong>: edit files together in real time, change the main file,
            compiler and language settings, compile the PDF, save revisions, start and merge
            versions, export source archives, comment, and accept or reject suggested edits.
          </li>
          <li>
            <strong>Reviewer</strong>: read the paper, start and reply to comment threads, and
            propose edits without changing the manuscript directly.
          </li>
          <li>
            <strong>Viewer</strong>: read the files and compiled PDF without editing or commenting.
          </li>
        </ul>
      </Section>

      <Section id="reviews" title="Reviews: comments, suggested edits, findings">
        <p>
          Open <strong>Review</strong> in the top bar to work through feedback. To start a
          discussion or suggest an edit, select text and choose <strong>Comment</strong> or{' '}
          <strong>Suggest</strong>.
        </p>
        <ul className="report">
          <li>
            <strong>Comments</strong>: discussion threads anchored to a passage in the text, with
            replies and resolution.
          </li>
          <li>
            <strong>Suggested edits</strong>: proposed wording changes shown as a before-and-after
            diff with a reason. PaperWeave checks for changes to numbers, units, negations,
            certainty, causation, scope and citations. An owner or editor can accept or reject each
            proposal.
          </li>
          <li>
            <strong>Findings</strong>: spelling and grammar checks under <strong>Language</strong>{' '}
            (checked on PaperWeave&rsquo;s own LanguageTool service, never sent to a third party),
            When the owner enables AI assistance, <strong>AI Review</strong> can propose changes and
            ask questions about a selected passage.
          </li>
        </ul>
      </Section>

      <Section id="versions" title="Versions">
        <p>
          Open <strong>Menu → History</strong> to compare two revisions. Owners and editors can also
          save named revisions.
        </p>
        <p>
          When versions are enabled, owners and editors can start a <strong>version</strong>: a
          linked copy of a revision of <code>main</code> (up to 10 versions per paper) for trying a
          restructuring or preparing a venue-specific cut. Use the <strong>Version</strong> menu in
          the top bar to switch between <code>main</code> and another version, bring a version up to
          date from <code>main</code>, or merge it back into <code>main</code>.
        </p>
      </Section>

      <Section id="download" title="Download PDF and source">
        <p>
          Open <strong>Menu</strong> in the top-left corner of the editor. The PDF toolbar also has
          a button for downloading the PDF.
        </p>
        <ul className="report">
          <li>
            <strong>Download PDF</strong> saves the latest compiled PDF.
          </li>
          <li>
            <strong>Download source ZIP</strong> exports all project files for owners and editors,
            ready for journal upload, arXiv, or local TeX builds.
          </li>
          <li>
            <strong>Download ZIP with review data</strong> includes comments and proposed changes
            with the source files for owners and editors.
          </li>
          <li>
            <strong>Check before submitting</strong> checks for missing files, undefined labels,
            unresolved citations, compiler warnings, and stale charts. When the paper is ready,
            owners and editors can download a matching ZIP and PDF from the same revision.
          </li>
        </ul>
      </Section>

      <Section id="ai-assistant" title="The AI assistant">
        <p>
          AI writing assistance is <strong>off by default</strong> for a new paper. The owner can
          change it in <strong>Menu → Settings</strong>. A new version inherits the setting from{' '}
          <code>main</code> when you create it.
        </p>
        <p>
          When enabled, the assistant sends your question, recent messages, the active file name and
          ID, and any attached build error to the provider. It can include your selection and
          surrounding text, or text from the active file if you select nothing. The{' '}
          <strong>Include paper outline &amp; bibliography</strong> option adds file names and IDs,
          the outline, bibliography entries and glossary terms. AI Review sends the selected
          passage, your instructions and glossary terms.
        </p>
        <p>
          PaperWeave uses your working Anthropic key first, then your connected OpenRouter account.
          If neither is available, it uses PaperWeave&rsquo;s Anthropic account when configured. You
          can review the assistant&rsquo;s suggestions, send them to{' '}
          <strong>Proposed changes</strong>, insert them or ignore them. The assistant does not edit
          your files on its own.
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
          We run automated browser tests in <strong>Chromium</strong>. Chrome and Edge use Chromium.
          We do not run these tests in Firefox or Safari.
        </p>
      </Section>

      <Section id="contact" title="Contact">
        <p>
          For questions, bug reports, or help importing a paper, email{' '}
          <a href="mailto:support@paperweave.tech">support@paperweave.tech</a>.
        </p>
      </Section>
    </PublicSheet>
  );
}
