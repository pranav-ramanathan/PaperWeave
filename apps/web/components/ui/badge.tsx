import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import { cn } from '../../lib/utils';

/*
 * A tag: a word in a hairline box with a 4 px radius, never a pill and never a wash. `caps` is the
 * tag with no box at all, in small capitals (a role, a state). Only a mark carries a hue: the
 * review kinds and `ok` keep their colour in the words and the line, and `destructive` is red.
 * Colour is never the only sign, so a badge always holds words.
 */
const badgeVariants = cva(
  'group/badge inline-flex min-h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-[4px] border border-transparent px-1.5 py-0.5 text-xs font-medium whitespace-nowrap transition-colors [&>svg]:pointer-events-none [&>svg]:size-3 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive',
  {
    variants: {
      variant: {
        default: 'border-line-strong text-foreground [a]:hover:bg-muted',
        secondary: 'bg-muted text-foreground [a]:hover:bg-muted',
        destructive: 'border-destructive/50 text-destructive [a]:hover:bg-destructive/10',
        outline: 'border-border text-foreground [a]:hover:bg-muted',
        ghost: 'hover:bg-muted hover:text-foreground',
        link: 'px-0 text-foreground underline decoration-foreground/45 underline-offset-4 hover:decoration-foreground',
        caps: 'min-h-0 rounded-none border-0 p-0 font-caps text-[1.0625rem] leading-none font-normal tracking-[0.045em] text-muted-foreground lowercase',
        comment: 'border-comment-line/60 text-comment',
        proposal: 'border-proposal-line/60 text-proposal',
        finding: 'border-finding-line/60 text-finding',
        model: 'border-model-line/60 text-model',
        ok: 'border-ok-line/60 text-ok',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

function Badge({
  className,
  variant = 'default',
  asChild = false,
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'span';

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
