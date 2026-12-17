import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../lib/utils';

export type NoticeKind = 'info' | 'warning' | 'error' | 'success';

/**
 * How the words are announced, as the app does today:
 *  - `status` and `alert`: the words are the live region (`Result`, app/Result.tsx). An alert is
 *    said at once; on a page (`main.page`) functional.css puts "Problem: " before it, which is
 *    why the role is on the words and not on the box (the prefix would land before the icon).
 *  - `polite`: the words are a polite live region, as the editor's notice has it
 *    (`.editor-notice`): the region is always there, so that a screen reader hears words that
 *    arrive in it. Keep it mounted; draw the box's edge only while there is something to say.
 *  - `off`: a note in the flow, not announced.
 * Default: `alert` for an error, `status` for the others.
 */
export type NoticeLive = 'alert' | 'status' | 'polite' | 'off';

// A problem has a 2 px rule at its left in its mark's colour; what is not a problem has none.
const KINDS = {
  info: 'text-muted-foreground',
  success: 'text-foreground',
  warning: 'border-l-2 border-l-comment-line pl-3 text-foreground',
  error: 'border-l-2 border-l-finding-line pl-3 text-foreground',
} as const;

/**
 * A notice: a line that says what happened. Plain text, with a 2 px rule at its left in the
 * mark's colour when it reports a problem (an error, a warning) and nothing at all when it does
 * not. No box, no wash, no icon: the words are the message, never the colour. `actions` are the
 * things a person can do about it, in a group named `actionsLabel`. It keeps the height it had as
 * a box, so that nothing beside it in the editor moves.
 */
export function Notice({
  kind = 'info',
  live,
  children,
  actions,
  actionsLabel,
  className,
  ...rest
}: {
  kind?: NoticeKind;
  live?: NoticeLive;
  children?: ReactNode;
  actions?: ReactNode;
  actionsLabel?: string;
} & Omit<ComponentProps<'div'>, 'role' | 'aria-live'>) {
  const how = live ?? (kind === 'error' ? 'alert' : 'status');
  return (
    <div
      {...rest}
      className={cn(
        'flex flex-wrap items-baseline gap-x-4 gap-y-1 py-[calc(0.5rem+1px)] [overflow-wrap:anywhere]',
        KINDS[kind],
        className,
      )}
    >
      <span
        className="min-w-0 flex-1"
        role={how === 'alert' || how === 'status' ? how : undefined}
        aria-live={how === 'polite' ? 'polite' : undefined}
      >
        {children}
      </span>
      {actions && (
        <span
          role="group"
          aria-label={actionsLabel}
          className="flex flex-wrap items-baseline gap-x-4 gap-y-1"
        >
          {actions}
        </span>
      )}
    </div>
  );
}
