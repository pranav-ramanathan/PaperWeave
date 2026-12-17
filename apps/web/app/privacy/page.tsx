import type { Metadata } from 'next';
import { SmallPage } from '../../components/small-page';

// The text of docs/legal/privacy.md, kept here as JSX: the app has no markdown renderer.
export const metadata: Metadata = { title: 'Privacy policy' };

const LEGAL_SHEET =
  '[&_h2]:mt-2 [&_h2]:font-heading [&_h2]:text-lg [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 [&_td]:border-t [&_td]:py-1 [&_td]:pr-3 [&_td]:align-top [&_th]:py-1 [&_th]:pr-3 [&_th]:text-left';

export default function Privacy() {
  return (
    <SmallPage wide className={LEGAL_SHEET}>
      <h1>Privacy policy</h1>
      <p className="text-muted-foreground">Last updated 17 December 2026</p>
      <p>
        This policy explains what PaperWeave collects, why, who else handles it, and what you can
        ask us to do with it.
      </p>

      <h2>Who we are</h2>
      <p>
        PaperWeave is a web LaTeX editor at paperweave.tech, run by Pranav Ramanathan as an
        individual in the United Kingdom. He is the data controller for your personal data.
      </p>
      <p>
        Contact: <a href="mailto:privacy@paperweave.tech">privacy@paperweave.tech</a>. For abuse
        reports write to <a href="mailto:abuse@paperweave.tech">abuse@paperweave.tech</a>, for
        security issues to <a href="mailto:security@paperweave.tech">security@paperweave.tech</a>,
        and for help to <a href="mailto:support@paperweave.tech">support@paperweave.tech</a>.
      </p>
      <p>PaperWeave is a free, invite-only beta. You must be 16 or over to use it.</p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Account details</strong>: your email address and display name. If you set a
          password, we store only a salted hash of it, never the password itself; and where the
          service&rsquo;s leaked-password check is turned on, the first five characters of the
          password&rsquo;s SHA-1 hash are sent to haveibeenpwned.com to check it against known
          leaks.
        </li>
        <li>
          <strong>Your work</strong>: papers and their files, comments, review items and version
          history.
        </li>
        <li>
          <strong>Waitlist</strong>: the email address you give when you ask to join.
        </li>
        <li>
          <strong>Technical data</strong>: IP addresses, used to limit how often requests can be
          made. They are held only for as long as each limit lasts, and in short-lived server logs.
        </li>
        <li>
          <strong>Server logs</strong>: records of requests and errors. They are kept in a rolling
          50 MB window, so older entries are overwritten within days.
        </li>
        <li>
          <strong>Cookies</strong> for sign-in, theme choice and connecting OpenRouter (see Cookies
          below).
        </li>
      </ul>
      <p>We do not sell your data, show adverts or use tracking or analytics cookies.</p>

      <h2>Why we use it, and our lawful basis</h2>
      <table>
        <thead>
          <tr>
            <th>Purpose</th>
            <th>Lawful basis</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              Running your account, storing, building and showing your papers, sharing them with the
              people you invite, sending sign-in links
            </td>
            <td>Contract: we need it to provide the service you asked for</td>
          </tr>
          <tr>
            <td>Managing the waitlist and sending invitations</td>
            <td>Legitimate interests: letting people join the beta in order</td>
          </tr>
          <tr>
            <td>Security, rate limits, preventing abuse, keeping backups</td>
            <td>Legitimate interests: keeping the service and your work safe</td>
          </tr>
          <tr>
            <td>AI writing assistance on a paper</td>
            <td>
              Consent: the paper’s owner turns it on for that paper and can turn it off at any time
            </td>
          </tr>
        </tbody>
      </table>

      <h2>Who else handles your data</h2>
      <p>We use these processors. Each handles data only on our instructions.</p>
      <ul>
        <li>
          <strong>Oracle Cloud</strong> hosts the service, in its UK (London) region.
        </li>
        <li>
          <strong>Resend</strong> sends our emails, such as sign-in links and invitations. It is in
          the United States.
        </li>
        <li>
          <strong>Backblaze B2</strong> stores encrypted off-site backups in a Backblaze data
          centre. The backups are encrypted before they leave our server.
        </li>
        <li>
          <strong>Anthropic</strong> receives text only when a paper’s owner has turned on AI
          writing assistance. The assistant can send your question, recent messages, the active file
          name and ID, selected and surrounding text or part of the active file, and build errors.
          With paper context enabled it can also send file names, the outline, bibliography entries
          and glossary terms. AI reviews can send the passage, instructions and glossary terms.
        </li>
        <li>
          <strong>OpenRouter or Anthropic, through your own account</strong>: if you connect your
          own AI account, we verify your API key with the provider and store it encrypted. When your
          account is used, the same types of information go to that provider under your agreement
          with it.
        </li>
        <li>
          <strong>Crossref</strong> receives only a DOI, when you look one up to add a citation.
        </li>
      </ul>
      <p>
        Spelling and grammar checks use LanguageTool, which runs on our own server, so that text
        does not leave it.
      </p>

      <h2>Transfers outside the UK</h2>
      <p>
        Some processors are in the United States. Where the provider is certified under the UK-US
        data bridge, we rely on that. Otherwise we use the UK International Data Transfer Agreement
        or the UK Addendum to the EU standard contractual clauses.
      </p>

      <h2>How long we keep it</h2>
      <ul>
        <li>Account details and your work: while your account exists.</li>
        <li>We remove unapproved waitlist entries 90 days after the first request.</li>
        <li>Backups: 30 days, then deleted.</li>
        <li>Server logs: a rolling 50 MB window.</li>
        <li>IP addresses for rate limits: only as long as the limit lasts.</li>
      </ul>
      <p>
        When you delete your account, your data is removed from the live service, and from backups
        as they expire, within 30 days.
      </p>

      <h2>Your rights</h2>
      <p>You can ask us to:</p>
      <ul>
        <li>give you a copy of your data (access);</li>
        <li>correct it (rectification);</li>
        <li>
          delete it (erasure). Delete your account at <a href="/account">/account</a>;
        </li>
        <li>limit how we use it (restriction);</li>
        <li>
          give you your data in a reusable form (portability). Owners and editors can download the
          source files of their papers as a ZIP.
        </li>
        <li>stop using it where we rely on legitimate interests (objection).</li>
      </ul>
      <p>
        Email <a href="mailto:privacy@paperweave.tech">privacy@paperweave.tech</a>. We will reply
        within one month.
      </p>
      <p>
        If you are unhappy with how we handle your data, you can complain to the Information
        Commissioner’s Office (<a href="https://ico.org.uk">ico.org.uk</a>). We would appreciate the
        chance to put things right first.
      </p>

      <h2>Cookies</h2>
      <p>
        PaperWeave sets one strictly necessary cookie when you sign in:{' '}
        <code>better-auth.session_token</code> (with a <code>__Secure-</code> prefix on HTTPS), plus
        a short-lived companion, <code>better-auth.session_data</code>, that caches the same session
        for 60 seconds. They keep you signed in and are removed when you sign out. Because they are
        strictly necessary, we do not ask for consent and there is no cookie banner. If you choose a
        light or dark theme, <code>pw_theme</code> remembers it for a year. Connecting OpenRouter
        uses <code>paperweave-openrouter</code> (prefixed with <code>__Host-</code> on HTTPS) for up
        to ten minutes to verify the connection.
      </p>

      <h2>Children</h2>
      <p>PaperWeave is not for anyone under 16.</p>

      <h2>Changes</h2>
      <p>
        If we change this policy in a way that matters, we will email you before the change takes
        effect. See also our <a href="/terms">terms of use</a>.
      </p>
    </SmallPage>
  );
}
