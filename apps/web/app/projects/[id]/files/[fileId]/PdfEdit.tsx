'use client';

// Editing in the PDF: a single click on a citation or a formula in the compiled PDF opens the
// formula window on exactly the LaTeX that made it, and Apply changes that stretch of the file
// (or proposes the change, for a role that may only propose) and builds the PDF again.
//
// It is a pointer shortcut and nothing more: every piece it reaches is also reached from the
// keyboard in the Source and Visual views, which stay the way to edit without a pointer.
import type { CommandResult } from '@paperweave/bridge';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { requestCompile } from '../../../../../lib/workspace-bus';
import type { Spot } from './PdfView';
import { FormulaBox, type FormulaRequest } from './Tools';

/** Inlined at build time: with it unset, the PDF pane is as it was, without a listener more. */
export const PDF_EDIT = process.env.NEXT_PUBLIC_PDF_EDIT === '1';

/** What the server says is under a click (GET …/piece). */
type Piece =
  | { refused: true; why: string; pending?: true; detail?: string }
  | {
      refused?: undefined;
      fileId: string;
      path: string;
      kind: 'cite' | 'math' | 'display';
      from: number;
      to: number;
      text: string;
      canEdit: boolean;
      canPropose: boolean;
    };

/** No macros are at hand in the PDF pane: the preview draws the formula without the paper's own. */
const NO_MACROS: Record<string, string> = {};
/** How long a message about a click stays, when nothing else moves it on. */
const SAID_FOR_MS = 6000;
/** How long after a "still being prepared" answer the same click is asked about once more. */
const ASK_AGAIN_MS = 3000;
const CONFLICT = 'This changed while you were editing. Click it in the PDF again.';
const UNREADABLE = 'That edit could not be made. Try again in a moment.';

const errorOf = (body: unknown) =>
  body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string'
    ? (body as { error: string }).error
    : '';

/**
 * For BuildPane: `onEditAt` for PdfView, the piece just edited (`pending`, for PdfView to mark
 * until a new PDF is shown) and `view`, the status line and the formula window to render.
 * `buildId` is the build whose PDF is shown.
 */
export function usePdfEdit(projectId: string, buildId: string | null) {
  const [said, setSaid] = useState('');
  const [request, setRequest] = useState<FormulaRequest | null>(null);
  const [pending, setPending] = useState<(Spot & { pdf: string }) | null>(null);
  // Only the answer to the latest click counts.
  const asked = useRef(0);
  // A reader has been told once that they cannot change the paper: further clicks ask nothing.
  const readOnly = useRef(false);
  const sayTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const againTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const say = useCallback((text: string, linger = true) => {
    clearTimeout(sayTimer.current);
    setSaid(text);
    if (linger && text) sayTimer.current = setTimeout(() => setSaid(''), SAID_FOR_MS);
  }, []);
  useEffect(
    () => () => {
      clearTimeout(sayTimer.current);
      clearTimeout(againTimer.current);
    },
    [],
  );

  const onEditAt = useCallback(
    async (page: number, x: number, y: number, again = false) => {
      if (!buildId || readOnly.current) return;
      clearTimeout(againTimer.current);
      const n = ++asked.current;
      // Asking again keeps "still being prepared" on screen until the answer replaces it.
      if (!again) say('');
      const url = `/projects/${projectId}/builds/${buildId}/piece`;
      const res = await fetch(`${url}?page=${page}&x=${x.toFixed(2)}&y=${y.toFixed(2)}`).catch(
        () => null,
      );
      const body: unknown = await res?.json().catch(() => null);
      if (n !== asked.current) return;
      if (!res?.ok || !body || typeof body !== 'object')
        return say(errorOf(body) || 'What is there could not be looked up. Try again.');
      const piece = body as Piece;
      if (piece.refused) {
        // The map is made a few seconds after each build, which is when someone who has just
        // edited clicks next: ask once more by ourselves, unless another click came meanwhile.
        if (piece.pending && !again)
          againTimer.current = setTimeout(() => {
            if (n === asked.current) void onEditAt(page, x, y, true);
          }, ASK_AGAIN_MS);
        return say(piece.why);
      }
      if (!piece.canEdit && !piece.canPropose) {
        readOnly.current = true;
        return say('You can read this paper, but not change it.');
      }
      const propose = !piece.canEdit;
      // The key goes with the replacement it was made for: pressing Apply again on the same text,
      // after an answer was lost, is a retry and the server answers it as one.
      let last: { text: string; key: string } | null = null;
      const apply = async (replacement: string): Promise<CommandResult | { problem: string }> => {
        const key = last && last.text === replacement ? last.key : crypto.randomUUID();
        last = { text: replacement, key };
        // The click, not the offsets: the server looks the piece up again at Apply.
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            fileId: piece.fileId,
            key,
            page,
            // As the GET sent them, so the lookup at Apply is of the same place.
            x: Number(x.toFixed(2)),
            y: Number(y.toFixed(2)),
            expected: piece.text,
            replacement,
            ...(propose && { propose: true }),
          }),
        }).catch(() => null);
        if (!res) return { problem: UNREADABLE };
        const answer: unknown = await res.json().catch(() => null);
        const result = (answer as { result?: unknown } | null)?.result;
        if (res.status === 409 || result === 'conflict') return { problem: CONFLICT };
        if (!res.ok) return { problem: errorOf(answer) || UNREADABLE };
        if (result === 'proposed') {
          say('Proposed. It is in the Review panel.');
          return 'applied';
        }
        if (result === 'applied' || result === 'duplicate') {
          say(`Changed in ${piece.path}. Compiling…`);
          setPending({ page, x, y, pdf: buildId });
          requestCompile();
          return result;
        }
        return { problem: UNREADABLE };
      };
      // The formula window has no line for the file, so the status under it says which file the
      // edit changes, for as long as the window is open.
      say(
        propose
          ? `Your edit will be proposed as a change to ${piece.path}.`
          : `Editing ${piece.path}.`,
        false,
      );
      setRequest({
        src: piece.text,
        place: null,
        what: piece.kind === 'cite' ? 'citation' : undefined,
        apply,
      });
    },
    [projectId, buildId, say],
  );

  const done = useCallback(() => {
    setRequest(null);
    // A message the edit left ("Proposed…", "Changed…") stays its while; "Editing …" goes.
    setSaid((now) => (/^(Editing |Your edit will be proposed)/.test(now) ? '' : now));
  }, []);

  const view: ReactNode = (
    <>
      {/* A live region, not role="status": the build pane's status stays its only one. */}
      <p className="pdf-edit-said" aria-live="polite" aria-atomic="true">
        {said}
      </p>
      <FormulaBox request={request} macros={NO_MACROS} onDone={done} />
    </>
  );
  return {
    onEditAt: (page: number, x: number, y: number) => void onEditAt(page, x, y),
    // Until a new PDF is shown.
    pending: pending && pending.pdf === buildId ? pending : null,
    view,
  };
}
