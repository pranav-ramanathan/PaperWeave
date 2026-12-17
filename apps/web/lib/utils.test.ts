import { expect, test } from 'vitest';
import { cn } from './utils';

test('cn: a size from the type scale is a size, not a colour', () => {
  expect(cn('text-caption text-background')).toBe('text-caption text-background');
  expect(cn('text-sm text-title')).toBe('text-title');
  expect(cn('text-display', 'text-foreground')).toBe('text-display text-foreground');
});
