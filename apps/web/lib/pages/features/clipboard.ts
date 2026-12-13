// Pages feature: copy, cut and paste keep what the page made (G1-F21; phd-student N2).
//
// Copy and cut. The selection's LaTeX, as the file has it (`Bridge.sourceOf`), goes on the
// clipboard as `LATEX_TYPE` and in a `data-pw-latex` attribute of the HTML (for a browser that
// keeps no types of its own), beside `text/plain`, which is what a reader sees: "Section 2", "[1]",
// a formula's LaTeX. Without LaTeX that stands alone (half of an `\emph`) there are only the words
// and the HTML, as before.
//
// Paste. LaTeX from the clipboard goes in as LaTeX (`Bridge.pasteSource`), in place of the
// selection, in one step of the undo history: the page then draws the same commands it drew
// where they came from, in this paper or another, a label this one lacks included (the page
// draws what a build prints, "??"). Anything else is as it was: the words of the clipboard,
// escaped (translate.ts), and the HTML of another app is never read as LaTeX. Pasting into Source
// is the source view's (FileEditor.tsx): it reads `LATEX_TYPE` too.
import { LATEX_TYPE, fromSrc, pasteable } from '@paperweave/bridge';
import { Fragment, type Node as PMNode, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { PagesFeature } from '../feature';
import { hasInlineNotice, hiddenInline, unprintedOf } from '../pageone';

const key = new PluginKey('pages-clipboard');

/** The attribute of the clipboard's HTML that holds the LaTeX, for a browser that drops the type. */
const ATTRIBUTE = 'data-pw-latex';

/**
 * Have the editor read the screen now: a selection the browser has just made (a click with
 * Shift) is told to the editor in a task of its own, and a copy can come first.
 */
function readScreen(view: EditorView) {
  const observer = (view as unknown as { domObserver: { forceFlush(): void; flush(): void } })
    .domObserver;
  observer.forceFlush();
  observer.flush();
}

/** What a reader sees of an inline atom: what the page draws, or its LaTeX where it draws that. */
function printedAtom(view: EditorView, node: PMNode, pos: number): string {
  const src = String(node.attrs.src ?? '');
  // A formula's printed text is its LaTeX (a drawn formula has no words of its own).
  if (node.type.name === 'math_inline') return src;
  const dom = view.nodeDOM(pos);
  return typeof HTMLElement !== 'undefined' && dom instanceof HTMLElement
    ? (dom.getAttribute('data-citation-text') ?? dom.textContent ?? src)
    : src;
}

const isHidden = (node: PMNode) => !!unprintedOf(node) || (node.isInline && hiddenInline(node));

function filterFragment(fragment: Fragment): Fragment {
  const out: PMNode[] = [];
  fragment.forEach((node) => {
    if (isHidden(node)) return;
    out.push(node.content.size ? node.copy(filterFragment(node.content)) : node);
  });
  return Fragment.fromArray(out);
}

/** A clipboard slice with unprinted blocks and hidden inline commands stripped for external apps. */
function printedSlice(slice: Slice): Slice {
  if (!slice.content.childCount) return slice;
  const keptFirst = !isHidden(slice.content.firstChild!);
  const keptLast = !isHidden(slice.content.lastChild!);
  const content = filterFragment(slice.content);
  if (!content.childCount) return Slice.empty;
  return new Slice(content, keptFirst ? slice.openStart : 0, keptLast ? slice.openEnd : 0);
}

/** The words of a stretch of the document as a reader sees them; blocks a blank line apart. */
export function printedText(view: EditorView, from: number, to: number): string {
  let out = '';
  let first = true;
  view.state.doc.nodesBetween(from, to, (node, pos) => {
    if (isHidden(node)) return false;
    if (node.isText) {
      out += node.text!.slice(Math.max(0, from - pos), to - pos);
      return false;
    }
    if (node.isInline) {
      out += printedAtom(view, node, pos);
      return false;
    }
    if (node.isTextblock || node.isAtom) {
      if (!first) out += '\n\n';
      first = false;
      if (node.isAtom) {
        out += String(node.attrs.src ?? '');
        return false;
      }
    }
    return true;
  });
  // A tie (`~`) is a no-break space on the page; another app wants a space.
  return out.replaceAll(String.fromCharCode(160), ' ');
}

const escapeAttribute = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The LaTeX in a clipboard's HTML that this feature wrote there, or ''. */
function latexOfHtml(html: string): string {
  if (!html.includes(ATTRIBUTE)) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return doc.querySelector(`[${ATTRIBUTE}]`)?.getAttribute(ATTRIBUTE) ?? '';
}

export const clipboard: PagesFeature = {
  name: 'clipboard',
  mount(env) {
    const { bridge, source } = env;

    const copy = (view: EditorView, event: Event) => {
      const data = (event as ClipboardEvent).clipboardData;
      const cut = event.type === 'cut';
      if (!data || (cut && !env.editable())) return false;
      readScreen(view);
      const { selection } = view.state;
      if (selection.empty) return false;
      const latex = bridge.sourceOf(view.state);
      const { dom } = view.serializeForClipboard(printedSlice(selection.content()));
      const plain = printedText(view, selection.from, selection.to);
      // No LaTeX that stands alone (half of an `\emph`): the words and the HTML, as the editor
      // would have put them, and a cut is the editor's own (the bridge refuses what it must).
      if (latex === null) {
        event.preventDefault();
        data.clearData();
        data.setData('text/html', dom.innerHTML);
        data.setData('text/plain', plain);
        if (cut) view.dispatch(view.state.tr.deleteSelection().scrollIntoView());
        return true;
      }
      event.preventDefault();
      data.clearData();
      data.setData(
        'text/html',
        `<div ${ATTRIBUTE}="${escapeAttribute(latex)}">${dom.innerHTML}</div>`,
      );
      data.setData('text/plain', plain);
      data.setData(LATEX_TYPE, latex);
      if (cut) {
        source.undo.stopCapturing();
        view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta('uiEvent', 'cut'));
        source.undo.stopCapturing();
      }
      return true;
    };

    const paste = (view: EditorView, event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!data || !env.editable()) return false;
      const latex = data.getData(LATEX_TYPE) || latexOfHtml(data.getData('text/html'));
      if (!latex || !pasteable(latex)) return false;
      readScreen(view);
      const { state } = view;
      if (
        hasInlineNotice(state.doc, state.selection.from, state.selection.to) ||
        bridge.protectsSelection(state)
      ) {
        bridge.onReject();
        return true;
      }
      source.undo.stopCapturing();
      const end = bridge.pasteSource(state, latex);
      source.undo.stopCapturing();
      if (end === null) return false;
      // The caret just after what was put in: the editor follows the shared text at once.
      const { doc } = view.state;
      const at = Math.min(fromSrc(bridge.model, doc, end), doc.content.size);
      view.dispatch(
        view.state.tr.setSelection(Selection.near(doc.resolve(at), -1)).scrollIntoView(),
      );
      return true;
    };

    return {
      plugins: [
        new Plugin({
          key,
          props: {
            handleDOMEvents: {
              copy,
              cut: copy,
              paste(view) {
                // ProseMirror reads the insertion context before it calls handlePaste.
                if (env.editable() && !view.composing) readScreen(view);
                return false;
              },
            },
            handlePaste: (view, event) => paste(view, event),
          },
        }),
      ],
    };
  },
};
