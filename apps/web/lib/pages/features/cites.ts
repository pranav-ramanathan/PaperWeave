// Pages feature: citations and references as the build printed them (P26; nodes/cite.ts,
// nodes/ref.ts, printed.ts). The layout asks them for their width; they are drawn as the text the
// PDF has where the command stands, or their key, muted, until a build has printed it; Enter on
// one opens its command. Each build that has a PDF is asked what it printed (printedfeed.ts); when
// that is in, every citation and reference is drawn again, and the text blocks that hold one are
// broken again with their new widths.
//
// G1: the same for any other inline command (nodes/rawcmd.ts), which is a `raw_inline` atom: a
// paper's own macro, `\lstinline`. The page owns that type's drawing and width (features/pageone.ts),
// so this draws and sizes only the commands, through the shared node view and width of the type.
//
// G1-F8: and a footnote's mark (nodes/footmark.ts), from what the hard feature reads of the PDF at
// the footnote's text.
import type { Node as PMNode } from '@tiptap/pm/model';
import { bibliography, onBibliography } from '../../bibliography';
import { numbers, onNumbers } from '../../numbers';
import type { PagesFeature } from '../feature';
import { onFootnotes } from '../footmarks';
import { createAtoms } from '../nodes/command';
import { splitsAcrossLines } from '../lines';
import { footmarkKind } from '../nodes/footmark';
import { citeKind, citeShown } from '../nodes/cite';
import { commandKind, isCommandNode } from '../nodes/rawcmd';
import { refKind } from '../nodes/ref';
import { isFootnote } from '../regions';
import { isCommand } from '../printed';
import type { CitationBlock } from '../printed';
import { printedFeed } from '../printedfeed';
import { pageShows } from '../shown';
import { textBlocks } from './settle';

/**
 * Whether a block holding an atom is to be broken again now that a build has said what the atom
 * shows: where it is another width than when its blocks were last broken, or is now (or no
 * longer) drawn otherwise than the PDF printed it (`otherwise`: by its key or its LaTeX). Both
 * set the block's lines: the second decides whether TeX's lines are judged against the face
 * drawn (view.ts `partOf`, G1-F18), and a footnote's mark counted "1" and printed "1" is as wide.
 * An atom with no width known is always broken again.
 */
export function drawnAgain() {
  const drawnAt = new WeakMap<object, string>();
  return (
    atom: object,
    width: number | undefined,
    otherwise: () => boolean,
    label = '',
  ): boolean => {
    if (width === undefined) return true;
    const drawn = `${width}|${otherwise()}|${label}`;
    if (drawnAt.get(atom) === drawn) return false;
    drawnAt.set(atom, drawn);
    return true;
  };
}

export const cites: PagesFeature = {
  name: 'cites',
  mount(env) {
    const { root, source, frame: f } = env;
    let feed: ReturnType<typeof printedFeed> | null = null;
    const printed = () => feed?.get() ?? new Map<string, string>();
    /** The build whose printed text the atoms are drawn with. */
    let printedBy: string | null = null;
    // PRINTED-INLINE: a citation no build printed where it stands, by the latest build's labels.
    const typed = (src: string) => feed?.cite(src);
    const cite = citeKind(printed, bibliography, typed);
    const kinds = [
      cite,
      refKind(printed, numbers),
      // In the face the paper's definitions name (G1-F27: `\sys` = `\textsf{Ward}` in sans); a
      // paper's macro that stands for a citation as that citation (`\yrcite{k}`).
      commandKind(
        () => feed?.runs() ?? new Map(),
        () => source.macros?.(),
        (src, target) => citeShown(src, printed(), bibliography(), typed, target),
        () => source.opaqueMacros?.(),
      ),
      footmarkKind(env.bridge, () => {
        // Asked while the editor is being made too (its first layout): then there is none yet.
        try {
          const view = env.view();
          return view && !view.isDestroyed ? view.state.doc : null;
        } catch {
          return null;
        }
      }),
    ];
    const atoms = createAtoms(
      {
        root,
        nonce: env.opts.nonce,
        bridge: env.bridge,
        editable: env.editable,
        run: source.run,
        say: source.say,
        held: source.held,
        source: env.sourceWidth,
        version: env.version,
        colW: f.colW,
        undo: {
          undo: () => source.undo.undo(),
          redo: () => source.undo.redo(),
          stop: () => source.undo.stopCapturing(),
        },
        resize(pos) {
          env.forget(env.view().state.doc.resolve(pos).parent);
          env.relayout('rebreak');
        },
      },
      kinds,
    );

    const again = drawnAgain();
    /** Whether an atom is drawn as its key or its LaTeX (`unlike`): not as the PDF printed it. */
    const drawnOtherwise = (node: PMNode) => {
      const kind = kinds.find((k) => k.type === node.type.name && (!k.draws || k.draws(node)));
      const how = kind?.shown(node.attrs.src as string, node).how;
      return how === 'key' || how === 'unknown' || how === 'source' || how === 'pending';
    };
    /** What an atom shows has changed: draw them again, and break the blocks that hold them. */
    let scheduled = false;
    let rebuild = false;
    const hadBlock = new WeakMap<PMNode, CitationBlock>();
    const changed = (newBuild = false) => {
      rebuild ||= newBuild;
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        const view = env.view();
        const checkContinued = rebuild && view.dom.querySelector('.pg-cite-head');
        rebuild = false;
        if (view.isDestroyed) return;
        atoms.redraw();
        const { doc } = view.state;
        let any = false;
        doc.descendants((node, pos) => {
          if (node.isTextblock) {
            const exact = feed?.block(node);
            const continued =
              !exact &&
              checkContinued &&
              (view.nodeDOM(pos) as HTMLElement | null)?.querySelector?.('.pg-cite-head');
            if (exact !== hadBlock.get(node) || continued) {
              if (exact) hadBlock.set(node, exact);
              else hadBlock.delete(node);
              env.forget(node);
              any = true;
            }
          }
          if (
            node.type.name !== 'cite' &&
            node.type.name !== 'ref' &&
            !isCommandNode(node) &&
            !isFootnote(node)
          )
            return;
          // Only where what it shows is another width, or is now (or no longer) as the PDF
          // printed it: a build of the same paper a few words on says again what the last one
          // said of nearly every atom, and breaking every paragraph that holds one again (and
          // sizing every box again, in hundreds of steps each a walk of the paper) was most of
          // the work between keys on a long paper (G1-F23).
          const size = atoms.widths[node.type.name] ?? atoms.sharedWidths[node.type.name];
          const label =
            node.type.name === 'cite' ? cite.shown(node.attrs.src, node).text : undefined;
          if (!again(node, size?.(node), () => drawnOtherwise(node), label)) return;
          env.forget(doc.resolve(pos).parent);
          any = true;
        });
        if (any) env.relayout('rebreak');
      });
    };
    const offs = [onBibliography(changed), onNumbers(changed), onFootnotes(env.bridge, changed)];
    // Find reads an atom as the page draws it (shown.ts, G1-F31): a citation, a reference, a
    // command, by the words it shows now. A footnote's mark is not words of the sentence.
    offs.push(
      pageShows((type, src, node) => {
        const kind = kinds.find(
          (k) =>
            k.type === type && (type !== 'raw_inline' || (k.noun === 'command' && isCommand(src))),
        );
        const shown = kind?.shown(src, node);
        return shown?.printedText ?? shown?.text ?? null;
      }),
    );
    // A command drawn in sans is drawn in the look's sans (G1-F27: KaTeX's copy of Computer
    // Modern's beside Latin Modern), which the galley's text does not use, so nothing has loaded
    // it when a command is first measured in it: measured in the machine's own sans, `\sys` was
    // more than 5% off the PDF's width, and the status said for a moment that it was drawn in
    // another face (CI, 1 run in 5). It is asked for by name here, and until it is in, the
    // atoms have not caught up with a build (`caughtUp`): the status does not judge them yet.
    // Once it is in, what was measured in its stand-in is measured again (a box of the PDF's
    // width keeps its width, its letters are fitted to it anew; a command the PDF gave no width
    // is as wide as it is drawn, and its block is broken again), and the page laid out again,
    // which has the status look again. The same for the look's small capitals, where it serves
    // them (`--pg-caps`, F27-SMALLCAPS: Latin Modern's, which nothing else draws in).
    let sansFor = '';
    let sansIn = false;
    let stopped = false;
    const first = (name: string) =>
      (getComputedStyle(root).getPropertyValue(name).split(',')[0] ?? '')
        .trim()
        .replace(/^["']|["']$/g, '');
    const loadSans = () => {
      const families = [first('--pg-sans') || 'KaTeX_SansSerif', first('--pg-caps')].filter(
        Boolean,
      );
      const family = families.join(', ');
      if (family === sansFor) return;
      sansFor = family;
      sansIn = false;
      const loading = Promise.all(
        families.map((f) => document.fonts?.load(`16px "${f}"`).catch(() => []) ?? []),
      );
      void loading
        .catch(() => [])
        .then(() => {
          if (sansFor !== family || stopped) return;
          sansIn = true;
          atoms.facesArrived();
          // Once the editor is there: before, its first layout measures them in the face.
          if (!feed) return;
          changed();
          env.relayout('rebreak');
        });
    };
    offs.push(() => void (stopped = true));
    loadSans();

    return {
      plugins: [atoms.plugin],
      nodeViews: atoms.nodeViews,
      sharedNodeViews: atoms.sharedNodeViews,
      layout: {
        inlineWidth: atoms.widths,
        sharedInlineWidth: atoms.sharedWidths,
        citationBlock: (node) => {
          const block = feed?.block(node);
          if (!block) return;
          for (const [offset, split] of block.splits) {
            const atom = node.nodeAt(offset);
            if (
              !splitsAcrossLines(atom) ||
              atom.marks.length ||
              printed().get(atom.attrs.src) !== split.text
            )
              return;
          }
          return block;
        },
      },
      // Once the editor has the file's text: the builds are asked what they printed.
      start(view) {
        feed = printedFeed({
          here: () => textBlocks(env.bridge, view.state.doc),
          file: () => source.path ?? null,
          paper: () => source.ytext.toString(),
          macros: () => source.macros?.(),
          opaqueMacros: () => source.opaqueMacros?.(),
          told(build, differs) {
            printedBy = build;
            // The look may have named another sans (Helvetica beside Times): asked for.
            loadSans();
            if (differs) changed(true);
            // After the redraw: a test, or a person, may look.
            queueMicrotask(() => queueMicrotask(() => void (root.dataset.printed = build)));
          },
        });
      },
      // An atom drawn as its key or its LaTeX is not what the PDF printed there (G1-F7).
      unlike(node, width) {
        let said: string | null = null;
        node.descendants((child) => {
          if (said) return false;
          const kind = kinds.find(
            (k) => k.type === child.type.name && (!k.draws || k.draws(child)),
          );
          if (!kind) return true;
          const { how } = kind.shown(child.attrs.src as string);
          // A footnote's mark by its key is the number the paper counts for it (footmark.ts), the
          // digits `article` prints: as wide as the PDF's, so a line too wide around it is the
          // face's (LINEMAP-FOOTNOTE pins footnoted paragraphs).
          if (width && how === 'key' && kind.noun === 'footnote') return false;
          if (how === 'key' || how === 'unknown')
            said = `a ${kind.noun} is shown by its key, not as the PDF prints it`;
          else if (how === 'source') said = `a ${kind.noun} is shown as its LaTeX`;
          else if (how === 'pending') said = `a ${kind.noun} is not built yet`;
          // Printed, but in another face or size than the PDF's (G1-F27).
          else said = atoms.notAsBuilt(child);
          return false;
        });
        return said;
      },
      caughtUp: (build) => printedBy === build && sansIn,
      destroy() {
        feed?.stop();
        for (const off of offs) off();
        atoms.destroy();
      },
    };
  },
};
