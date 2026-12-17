import * as React from 'react';
import { cn } from '../../lib/utils';

/* shadcn's textarea, changed like the input (see input.tsx). */
function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'flex field-sizing-content min-h-16 w-full rounded-md border border-input bg-card px-2.5 py-1.5 text-sm text-foreground transition-colors duration-(--pw-fast) hover:border-foreground/60 focus-visible:border-primary placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:bg-muted/60 disabled:opacity-60 aria-invalid:border-destructive',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
