import * as React from 'react';
import { cn } from '../../lib/utils';

/* shadcn's textarea, changed like the input (see input.tsx). */
function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'flex field-sizing-content min-h-16 w-full rounded-[6px] border border-input bg-card px-2.5 py-1.5 text-sm text-foreground transition-colors duration-(--pw-fast) hover:border-line-strong focus-visible:border-ink placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
