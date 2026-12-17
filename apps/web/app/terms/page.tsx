import type { Metadata } from 'next';
import { SmallPage } from '../../components/small-page';

// The text of docs/legal/terms.md, kept here as JSX: the app has no markdown renderer.
export const metadata: Metadata = { title: 'Terms of use' };

const LEGAL_SHEET =
  '[&_h2]:mt-2 [&_h2]:font-heading [&_h2]:text-lg [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 [&_td]:border-t [&_td]:py-1 [&_td]:pr-3 [&_td]:align-top [&_th]:py-1 [&_th]:pr-3 [&_th]:text-left';

export default function Terms() {
  return (
    <SmallPage wide className={LEGAL_SHEET}>
      <h1>Terms of use</h1>
      <p className="text-muted-foreground">Last updated 17 December 2026</p>
      <p>
        These terms are an agreement between you and Pranav Ramanathan, who runs PaperWeave as an
        individual in the United Kingdom (“we”). By using PaperWeave you accept them.
      </p>

      <h2>The service</h2>
      <p>
        PaperWeave is a web LaTeX editor. It is a free, invite-only beta. You must be 16 or over to
        use it.
      </p>

      <h2>Your papers stay yours</h2>
      <p>
        You keep all rights in your papers and files. You give us only the licence we need to host,
        build, display and back them up, and to show them to the people you share them with. The
        licence ends when you delete the paper or your account, apart from backup copies, which
        expire within 30 days.
      </p>

      <h2>Acceptable use</h2>
      <p>Do not use PaperWeave to:</p>
      <ul>
        <li>store or share anything illegal, or anything that infringes someone else’s rights;</li>
        <li>
          run abusive computing, such as cryptocurrency mining or deliberately endless builds in
          TeX;
        </li>
        <li>send spam or misuse invitations;</li>
        <li>
          try to break out of the build sandbox, get into other people’s papers or accounts, or
          disrupt the service.
        </li>
      </ul>
      <p>We may limit, suspend or remove content or accounts that break these rules.</p>

      <h2>Reporting content (notice and takedown)</h2>
      <p>
        To report content you believe is illegal or infringes your rights, email{' '}
        <a href="mailto:abuse@paperweave.tech">abuse@paperweave.tech</a> with a link to it and why.
        We will look at it promptly and may remove it.
      </p>
      <p>
        If your content was removed and you believe that was a mistake, reply to our notice or email{' '}
        <a href="mailto:abuse@paperweave.tech">abuse@paperweave.tech</a> with your reasons (a
        counter-notice). We will review it and restore the content if we agree.
      </p>

      <h2>Beta, provided as is</h2>
      <p>
        PaperWeave is a beta. It is provided as is, may change, and may sometimes be unavailable or
        lose data. Keep your own copies. Owners and editors can download the source files of their
        papers as a ZIP.
      </p>
      <p>
        To the extent the law allows, we are not liable for indirect or consequential loss, or for
        loss of data or profits. Nothing in these terms limits or excludes liability for death or
        personal injury caused by negligence, for fraud, or for anything else the law does not allow
        us to limit.
      </p>

      <h2>Ending</h2>
      <p>
        You can stop using PaperWeave at any time. To request account deletion, email{' '}
        <a href="mailto:privacy@paperweave.tech">privacy@paperweave.tech</a>. We may suspend or end
        your account if you break these terms, or close the beta. Where we can, we will give you
        notice so you can download your papers.
      </p>

      <h2>Changes</h2>
      <p>
        We will email you before a change to these terms takes effect. If you keep using PaperWeave
        after that, the new terms apply.
      </p>

      <h2>Law</h2>
      <p>
        These terms are governed by the law of England and Wales, and the courts of England and
        Wales have jurisdiction.
      </p>

      <h2>Contact</h2>
      <p>
        Questions: <a href="mailto:support@paperweave.tech">support@paperweave.tech</a>. Privacy:{' '}
        <a href="mailto:privacy@paperweave.tech">privacy@paperweave.tech</a>. See also our{' '}
        <a href="/privacy">privacy policy</a>.
      </p>
    </SmallPage>
  );
}
