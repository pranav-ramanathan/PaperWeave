import { afterEach, expect, it, vi } from 'vitest';
import { reveal } from './eye';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('reveals both axes of a rectangle with inherited edges', () => {
  const scrollBy = vi.fn();
  vi.stubGlobal('document', { scrollingElement: { scrollBy, scrollTop: 0, scrollLeft: 0 } });
  vi.stubGlobal('window', { innerHeight: 600, innerWidth: 800 });
  vi.stubGlobal('getComputedStyle', () => ({}));
  vi.stubGlobal('dispatchEvent', vi.fn());
  const rect = Object.create({
    get top() {
      return 660;
    },
    get bottom() {
      return 700;
    },
    get left() {
      return 750;
    },
    get right() {
      return 830;
    },
  });

  reveal({ parentElement: null } as Element, rect);

  expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 108, left: 38, behavior: 'instant' });
});
