import { FileText, GitBranch, Icon, MessageSquare } from '../../components/icon';
import { Mark } from '../../components/mark';
import { SiteFooter } from '../../components/site-footer';
import { buttonVariants } from '../../components/ui/button';
import { cn } from '../../lib/utils';

const FEATURES = [
  {
    icon: FileText,
    title: 'Write on the rendered page',
    body: 'Edit directly on the typeset paper, with the clean LaTeX source one click away whenever you want it.',
  },
  {
    icon: MessageSquare,
    title: 'Review like a journal',
    body: 'Leave comments and suggested edits right on the text, and accept or decline changes without messy mark-up.',
  },
  {
    icon: GitBranch,
    title: 'Versions, sharing and import',
    body: 'Save named revisions, invite co-authors by email, and bring existing papers in from an Overleaf .zip archive.',
  },
] as const;

/**
 * Pure-CSS sketch of a two-column academic sheet resting on the desk. Fixed ink-on-paper shades
 * keep the sheet readable on the dark desk without inverting it.
 */
function PageMock() {
  return (
    <div aria-hidden="true" className="rounded-lg border border-border bg-desk p-5 sm:p-7">
      <div className="mx-auto w-full max-w-[22.5rem] rounded-none border border-[#d3d9d5] bg-white px-6 py-7 shadow-[var(--shadow-rest)] sm:px-7 sm:py-8">
        <div className="flex items-center justify-between">
          <span className="block h-1 w-14 bg-[#cfd6d2]" />
          <span className="block h-1 w-4 bg-[#cfd6d2]" />
        </div>

        <div className="mt-4 flex flex-col items-center gap-2">
          <span className="block h-2.5 w-4/5 bg-[#1f2723]" />
          <span className="block h-2.5 w-3/5 bg-[#1f2723]" />
        </div>

        <div className="mt-3 flex items-center justify-center gap-2.5">
          <span className="block h-1.5 w-1/5 bg-[#8c9690]" />
          <span className="block h-1.5 w-1/4 bg-[#8c9690]" />
          <span className="block h-1.5 w-1/6 bg-[#8c9690]" />
        </div>

        <div className="my-4 h-px w-full bg-[#e3e8e4]" />

        <div className="grid grid-cols-2 gap-4 sm:gap-5">
          <div className="grid content-start gap-3">
            <span className="block h-1.5 w-2/5 bg-[#36403b]" />
            <div className="grid gap-1.5">
              <span className="block h-1.5 w-full bg-[#cfd6d2]" />
              <span className="block h-1.5 w-[94%] bg-[#cfd6d2]" />
              <div className="flex items-center gap-0.5">
                <span className="block h-1.5 w-1/4 bg-[#cfd6d2]" />
                <span className="flex h-2.5 w-2/5 items-center border-b-[1.5px] border-[#3b46c4] bg-[#eceefb] px-0.5">
                  <span className="block h-1.5 w-full bg-[#9aa2f5]" />
                </span>
                <span className="block h-3 w-0.5 shrink-0 bg-[#3b46c4]" />
                <span className="block h-1.5 flex-1 bg-[#cfd6d2]" />
              </div>
              <span className="block h-1.5 w-[98%] bg-[#cfd6d2]" />
              <span className="block h-1.5 w-[72%] bg-[#cfd6d2]" />
            </div>

            <span className="mt-1 block h-1.5 w-1/2 bg-[#36403b]" />
            <div className="grid gap-1.5">
              <span className="block h-1.5 w-[90%] justify-self-end bg-[#cfd6d2]" />
              <span className="block h-1.5 w-full bg-[#cfd6d2]" />
              <span className="block h-1.5 w-[95%] bg-[#cfd6d2]" />
              <span className="block h-1.5 w-[88%] bg-[#cfd6d2]" />
              <span className="block h-1.5 w-[60%] bg-[#cfd6d2]" />
            </div>
          </div>

          <div className="grid content-start gap-3">
            <div className="grid gap-1.5">
              <span className="block h-1.5 w-full bg-[#cfd6d2]" />
              <div className="flex items-center gap-0.5">
                <span className="block h-1.5 w-1/3 bg-[#cfd6d2]" />
                <span className="flex h-2.5 flex-1 items-center border-b-[1.5px] border-[#b86e00] bg-[#fff3dc] px-0.5">
                  <span className="block h-1.5 w-full bg-[#c99b56]" />
                </span>
              </div>
              <span className="block h-1.5 w-[96%] bg-[#cfd6d2]" />
              <span className="block h-1.5 w-[68%] bg-[#cfd6d2]" />
            </div>

            <div className="my-0.5 border border-[#dce2de] bg-[#f7f9f8] px-3 py-3">
              <span className="mx-auto block h-1.5 w-3/5 bg-[#9aa49e]" />
              <span className="mx-auto mt-1.5 block h-1.5 w-2/5 bg-[#b8c1bc]" />
            </div>

            <div className="grid gap-1.5">
              <span className="block h-1.5 w-full bg-[#cfd6d2]" />
              <span className="block h-1.5 w-[92%] bg-[#cfd6d2]" />
              <span className="block h-1.5 w-[97%] bg-[#cfd6d2]" />
              <span className="block h-1.5 w-[56%] bg-[#cfd6d2]" />
            </div>
          </div>
        </div>

        <span className="mx-auto mt-5 block h-1 w-3 bg-[#cfd6d2]" />
      </div>
    </div>
  );
}

export function LandingPage() {
  return (
    <div data-ui="next">
      <div className="flex min-h-dvh flex-col bg-background text-foreground">
        <header>
          <div className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-6 sm:px-6">
            <span className="flex items-center gap-2 font-heading text-[1.125rem] font-semibold tracking-tight text-foreground">
              <Mark />
              PaperWeave
            </span>
          </div>
        </header>

        <main className="flex-1 bg-background">
          <section className="mx-auto grid w-full max-w-5xl grid-cols-1 items-center gap-10 px-4 pt-6 pb-16 sm:px-6 sm:pt-12 sm:pb-20 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-14">
            <div className="grid gap-6">
              <h1 className="font-heading text-[2rem] leading-[1.14] font-semibold tracking-tight text-balance text-foreground sm:text-[2.625rem]">
                Edit your LaTeX paper on the page itself.
              </h1>
              <p className="max-w-[50ch] text-base leading-relaxed text-muted-foreground sm:text-[1.0625rem]">
                PaperWeave shows your paper as the PDF it will become, and lets you write, review
                and share it right there. Your LaTeX stays clean.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href="/sign-in"
                  className={cn(
                    buttonVariants({ variant: 'default', size: 'lg' }),
                    'min-h-10 px-5 text-center whitespace-normal',
                  )}
                >
                  Request access
                </a>
                <a
                  href="/sign-in"
                  className={cn(
                    buttonVariants({ variant: 'outline', size: 'lg' }),
                    'min-h-10 px-5 text-center whitespace-normal',
                  )}
                >
                  Sign in
                </a>
              </div>
            </div>

            <PageMock />
          </section>

          <section
            aria-label="What PaperWeave does"
            className="mx-auto w-full max-w-5xl px-4 pb-16 sm:px-6 sm:pb-24"
          >
            <div className="grid grid-cols-1 gap-8 border-t border-border pt-10 sm:grid-cols-3 sm:gap-10">
              {FEATURES.map((item) => (
                <div key={item.title} className="grid content-start gap-2.5">
                  <Icon icon={item.icon} className="size-5 text-primary" />
                  <h2 className="font-sans text-base leading-snug font-semibold text-foreground">
                    {item.title}
                  </h2>
                  <p className="text-sm leading-relaxed text-muted-foreground">{item.body}</p>
                </div>
              ))}
            </div>
          </section>
        </main>

        <SiteFooter />
      </div>
    </div>
  );
}
