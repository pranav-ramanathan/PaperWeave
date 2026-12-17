import type { ReactNode } from 'react';
import { SiteFooter } from '../../components/site-footer';

export default function SignInLayout({ children }: { children: ReactNode }) {
  return (
    <div data-ui="next">
      <div className="flex min-h-dvh flex-col bg-background text-foreground">
        <div className="flex flex-1 flex-col items-center justify-center [&>main]:w-full [&>main>div]:min-h-0 [&>main>div]:pb-4">
          {children}
          <p className="w-full max-w-md px-4 pb-10 text-center text-xs leading-relaxed text-muted-foreground [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 [&_a:hover]:no-underline">
            By continuing you agree to the <a href="/terms">Terms</a> and the{' '}
            <a href="/privacy">Privacy policy</a>.
          </p>
        </div>
        <SiteFooter />
      </div>
    </div>
  );
}
