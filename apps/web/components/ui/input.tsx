import * as React from 'react';
import { cn } from '../../lib/utils';

/*
 * A field as an instrument (in a toolbar, a menu, a panel): a hairline box with a 6 px radius, the
 * control-edge colour (--input, 3:1 or more on the sheet and the desk), 32 px tall (40 where the
 * pointer is coarse), no shadow. The edge goes to ink under the pointer and with the keyboard, and
 * the focus is next.css's solid ink outline. On a sheet it is a blank instead: a ruled line, from
 * `blank` on the field or `blanks` on its form (next/sheet.css), which this does not fight: every
 * class here is a utility, and those rules come after the utilities.
 */
function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'min-h-8 w-full min-w-0 rounded-[6px] border border-input bg-card px-2.5 py-1 text-sm text-foreground transition-colors duration-(--pw-fast) hover:border-line-strong focus-visible:border-ink file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive [@media(pointer:coarse)]:min-h-10',
        className,
      )}
      {...props}
    />
  );
}

export { Input };
