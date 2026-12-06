// Pages: the small field a construct opens into where it sits (DESIGN 2.3, 3.2). A formula is the
// first user (P25); a hard block's source is the next (P31). It is only a text field with the
// rules of leaving an open construct (DESIGN 3.1): Escape, Tab, an arrow past either end, or a
// click outside. What is done with the text is the caller's: this file changes nothing but its
// own field.
//
// A plain `<textarea>` on purpose: it is a real text field for the keyboard, the input methods and
// the screen readers (named by `label`), and it measures as monospaced text, which the layout needs
// (the paragraph reflows around the source's width).

/** How the person left the field. */
export type MiniExit = 'before' | 'after' | 'escape' | 'blur';

export type MiniOptions = {
  /** The field's accessible name ("LaTeX of formula"). */
  label: string;
  value: string;
  /** One line (an inline formula), or any number (a display, a block). */
  multiline: boolean;
  /** A person who may look but not change. */
  readOnly: boolean;
  /**
   * Whether an arrow past either end leaves the field (default true: a formula's). A hard block's
   * LaTeX keeps the arrows in it until Escape (G1-F16): it is many lines, and an arrow too many
   * took the next keys into the block after it.
   */
  arrowsLeave?: boolean;
  onInput(value: string): void;
  /**
   * The person left. `before` and `after` are by an arrow or Tab; `blur` by a click elsewhere,
   * and `to` is then what the keyboard went to, where the browser says.
   */
  onExit(how: MiniExit, to?: EventTarget | null): void;
};

export type Mini = {
  dom: HTMLTextAreaElement;
  value(): string;
  /** Put the caret at one end (and the keyboard in the field). */
  focus(at: 'start' | 'end'): void;
  /** The leaving was refused and the field stays: it may be left again. */
  stay(): void;
  /** Put other text in the field (a co-author's), the caret kept as near where it was. */
  set(value: string): void;
  destroy(): void;
};

/** The class of every open field: a formula's or a hard block's LaTeX, open where it sits. */
export const MINI_CLASS = 'pw-mini';

export function miniEditor(o: MiniOptions): Mini {
  const dom = document.createElement('textarea');
  dom.className = MINI_CLASS;
  dom.value = o.value;
  dom.readOnly = o.readOnly;
  dom.rows = 1;
  dom.spellcheck = false;
  dom.autocapitalize = 'off';
  dom.setAttribute('autocomplete', 'off');
  dom.setAttribute('aria-label', o.label);
  dom.setAttribute('wrap', o.multiline ? 'soft' : 'off');
  let done = false;
  const exit = (how: MiniExit, to?: EventTarget | null) => {
    if (done) return;
    done = true;
    o.onExit(how, to);
  };

  dom.addEventListener('input', () => o.onInput(dom.value));
  dom.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const { selectionStart: a, selectionEnd: b, value } = dom;
    const plain = !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
    const caret = a === b;
    const stop = () => (e.preventDefault(), e.stopPropagation());
    if (e.key === 'Escape') return (stop(), exit('escape'));
    if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey)
      return (stop(), exit(e.shiftKey ? 'before' : 'after'));
    if (e.key === 'Enter' && (!o.multiline || e.ctrlKey || e.metaKey))
      return (stop(), exit('after'));
    if (!plain || !caret || o.arrowsLeave === false) return;
    if (e.key === 'ArrowLeft' && a === 0) return (stop(), exit('before'));
    if (e.key === 'ArrowRight' && b === value.length) return (stop(), exit('after'));
    // Up and Down leave from the first and last line (all of an inline field's one line).
    if (e.key === 'ArrowUp' && !value.slice(0, a).includes('\n')) return (stop(), exit('before'));
    if (e.key === 'ArrowDown' && !value.slice(b).includes('\n')) return (stop(), exit('after'));
  });
  // A click elsewhere. Not the window losing the keyboard: the field is still the focus then.
  dom.addEventListener('blur', (e) => {
    if (dom.ownerDocument.activeElement !== dom) exit('blur', e.relatedTarget);
  });

  return {
    dom,
    value: () => dom.value,
    focus(at) {
      dom.focus({ preventScroll: true });
      const n = at === 'start' ? 0 : dom.value.length;
      dom.setSelectionRange(n, n);
    },
    stay() {
      done = false;
    },
    set(value) {
      if (value === dom.value) return;
      const [a, b] = [dom.selectionStart, dom.selectionEnd];
      dom.value = value;
      dom.setSelectionRange(Math.min(a, value.length), Math.min(b, value.length));
    },
    destroy() {
      done = true;
      dom.remove();
    },
  };
}
