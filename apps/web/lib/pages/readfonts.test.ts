import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { readFonts } from './view';

type Style = Partial<CSSStyleDeclaration>;

function stubDom(styles: Record<string, Style>) {
  class FakeElement {
    tagName: string;
    className = '';
    innerHTML = '';
    style = { cssText: '', getPropertyValue: () => '' };
    children: FakeElement[] = [];
    constructor(tag: string) {
      this.tagName = tag.toLowerCase();
    }
    setAttribute() {}
    append(...nodes: (FakeElement | string)[]) {
      for (const n of nodes) if (n instanceof FakeElement) this.children.push(n);
    }
    remove() {}
    get lastElementChild(): FakeElement | null {
      return this.children[this.children.length - 1] ?? null;
    }
    getBoundingClientRect() {
      return { top: 0, bottom: 10 };
    }
    querySelector(sel: string) {
      return { sel } as unknown as Element;
    }
  }

  const base: Style = {
    fontStyle: 'normal',
    fontWeight: '400',
    fontSize: '13.3333px',
    fontFamily: '"PW TeX Gyre Termes", serif',
    fontVariantCaps: 'normal',
    fontVariant: 'normal',
  };

  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeElement(tag),
  });
  vi.stubGlobal('getComputedStyle', (el: { sel?: string }) => ({
    ...base,
    ...(el?.sel ? styles[el.sel] : undefined),
  }));

  return new FakeElement('div') as unknown as HTMLElement;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('readFonts includes small-caps in the canvas font string only when small-caps is active', () => {
  const root = stubDom({
    strong: { fontWeight: '700' },
    code: { fontFamily: 'monospace' },
    h2: { fontWeight: '700', fontSize: '16px', fontVariantCaps: 'normal' },
    h3: { fontWeight: '700', fontSize: '14px' },
    h4: {
      fontWeight: '400',
      fontSize: '13.3333px',
      fontVariantCaps: 'small-caps',
      fontVariant: 'small-caps',
    },
    h5: {
      fontWeight: '400',
      fontSize: '13.3333px',
      fontVariantCaps: '',
      fontVariant: 'small-caps',
    },
  });

  const fonts = readFonts(root);

  expect(fonts.of('h4', [])).toBe('normal small-caps 400 13.3333px "PW TeX Gyre Termes", serif');
  expect(fonts.of('h4', ['textbf'])).toBe(
    'normal small-caps 700 13.3333px "PW TeX Gyre Termes", serif',
  );
  expect(fonts.of('h4', ['emph'])).toBe(
    'italic small-caps 400 13.3333px "PW TeX Gyre Termes", serif',
  );
  expect(fonts.of('h5', [])).toBe('normal small-caps 400 13.3333px "PW TeX Gyre Termes", serif');
  expect(fonts.of('h2', [])).toBe('normal 700 16px "PW TeX Gyre Termes", serif');
  expect(fonts.of('h3', [])).toBe('normal 700 14px "PW TeX Gyre Termes", serif');
  expect(fonts.of('p', [])).toBe('normal 400 13.3333px "PW TeX Gyre Termes", serif');
});

test('pages-view.css applies --pg-hN-variant to h2 through h6', () => {
  const css = readFileSync(resolve(import.meta.dirname, '../../app/next/pages-view.css'), 'utf8');
  for (const level of [2, 3, 4, 5, 6]) {
    expect(css).toMatch(
      new RegExp(
        `\\.pg-galley h${level}\\s*\\{[^}]*font-variant-caps:\\s*var\\(--pg-h${level}-variant,\\s*normal\\);`,
      ),
    );
  }
});
