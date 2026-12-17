import type { ReactNode } from 'react';
import { SiteFooter } from '../../components/site-footer';

/**
 * The pages that sign someone in or up: the slip (components/small-page.tsx) on the desk, and the
 * site's foot on the desk under it, as on the welcome page. The desk is this box, so that the
 * foot stands on it and not on a band below; next/sign-in.css lets the slip's own desk be as
 * tall as the slip.
 */
export default function SignInLayout({ children }: { children: ReactNode }) {
  return (
    <div data-ui="next">
      <div className="desk auth-desk text-foreground">
        {children}
        <SiteFooter />
      </div>
    </div>
  );
}
