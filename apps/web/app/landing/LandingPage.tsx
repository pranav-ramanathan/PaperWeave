import katex from 'katex';
import { AppBar } from '../../components/app-bar';
import { SiteFooter } from '../../components/site-footer';
import { buttonVariants } from '../../components/ui/button';
import { cn } from '../../lib/utils';

// A formula as Pages sets one: typeset here by the same KaTeX the editor uses, not a picture.
const GAUSS = katex.renderToString(
  String.raw`\int_{-\infty}^{\infty} e^{-x^{2}}\,\mathrm{d}x = \sqrt{\pi} \tag{1}`,
  { displayMode: true, throwOnError: false },
);

const ROLES = [
  ['Owner', 'Everything an editor does, and invites people, hands the paper over or deletes it'],
  ['Editor', 'Writes with you in real time, compiles, and accepts or declines suggested edits'],
  ['Reviewer', 'Reads, comments and suggests edits without changing the text'],
  ['Viewer', 'Reads the files and the compiled PDF'],
] as const;

/**
 * The welcome page: page one of a paper about the product. One sheet on the desk, set the way
 * \maketitle sets an article: the title, the two actions where the authors would be, an abstract,
 * then numbered sections (the numbers are drawn by app/next/landing.css, so a heading's text is
 * only its words). The formula, the table and the footnote are real typeset matter, not a drawing
 * of the product.
 */
export function LandingPage() {
  return (
    <div data-ui="next">
      <div className="desk flex flex-col">
        <AppBar className="desk-bar" home={null} />

        <main className="flex-1">
          <article className="sheet welcome">
            <header className="welcome-title">
              <h1 className="sheet-title">Edit your LaTeX paper on the page itself.</h1>
              <p className="welcome-actions">
                <a
                  href="/sign-in"
                  className={cn(buttonVariants({ variant: 'default', size: 'lg' }), 'px-5')}
                >
                  Request access
                </a>
                <a href="/sign-in" className="sheet-link welcome-signin">
                  Sign in
                </a>
              </p>
            </header>

            <section aria-labelledby="welcome-abstract" className="welcome-abstract">
              <p id="welcome-abstract" className="welcome-abstract-name">
                Abstract
              </p>
              <p>
                PaperWeave shows your paper as the PDF it will become, and lets you write, review
                and share it right there. Your LaTeX stays clean.
              </p>
            </section>

            <div className="welcome-body">
              <section aria-labelledby="welcome-write">
                <h2 id="welcome-write" className="sheet-section">
                  Write on the rendered page
                </h2>
                <p className="sheet-text">
                  Edit directly on the typeset paper, with the clean LaTeX source one click away
                  whenever you want it.<sup>1</sup> Type a formula between dollar signs and it is
                  set as you write:
                </p>
                <div className="welcome-display" dangerouslySetInnerHTML={{ __html: GAUSS }} />
              </section>

              <section aria-labelledby="welcome-review">
                <h2 id="welcome-review" className="sheet-section">
                  Review like a journal
                </h2>
                <p className="sheet-text">
                  Leave comments and suggested edits right on the text, and accept or decline
                  changes without messy mark-up. Each person on a paper has one of the four roles in
                  Table 1.
                </p>
                <table className="welcome-table">
                  <caption>Table 1: Who does what on a paper.</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="caps">
                        Role
                      </th>
                      <th scope="col" className="caps">
                        What they do
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {ROLES.map(([role, does]) => (
                      <tr key={role}>
                        <th scope="row">{role}</th>
                        <td>{does}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>

              <section aria-labelledby="welcome-versions">
                <h2 id="welcome-versions" className="sheet-section">
                  Versions, sharing and import
                </h2>
                <p className="sheet-text">
                  Save named revisions, invite co-authors by email, and bring existing papers in
                  from an Overleaf .zip archive.
                </p>
              </section>

              <p className="welcome-footnote">
                <sup>1</sup> Files you do not edit are kept byte for byte.
              </p>
            </div>

            <p className="welcome-folio" aria-hidden="true">
              1
            </p>
          </article>
        </main>

        <SiteFooter />
      </div>
    </div>
  );
}
