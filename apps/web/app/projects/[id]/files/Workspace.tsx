'use client';

import { useParams, useSelectedLayoutSegments } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { AssistantPanel } from '../../../../components/assistant-panel';
import { KitProvider } from '../../../../components/kit';
import { OverlayRoot } from '../../../../components/ui/overlay-root';
import { WorkspaceShell } from '../../../../components/workspace-shell';
import { onFiles, type PaperFile } from '../../../../lib/paperfiles';
import {
  activeEditor,
  getView,
  onActiveEditor,
  onView,
  openDrawer,
} from '../../../../lib/workspace-bus';
import Panes from './[fileId]/Panes';

/** Asks the open editor to show its caret's place in the PDF (FileEditor listens). */
const SYNC_FORWARD_EVENT = 'paperweave:sync-forward';
/** Asks the PDF to show the editor the place in the middle of its view (PdfView listens). */
const SYNC_BACKWARD_EVENT = 'paperweave:sync-backward';
/**
 * A review pane that knows how many open threads and proposed changes there are may say so with
 * `window.dispatchEvent(new CustomEvent(REVIEW_COUNT_EVENT, { detail: n }))`; until then the
 * count is the one the server read.
 */
const REVIEW_COUNT_EVENT = 'paperweave:review-count';

/**
 * The editor's frame, around the page of the file that is open: the app bar, the file sidebar,
 * the text and the PDF side by side with the SyncTeX arrows between them, and the drawer with
 * Review and the Assistant. It stays mounted while the person goes from file to file (only the
 * page in `children` changes), so the PDF and the drawer keep what they hold.
 *
 * The pages below a file (rename, delete) are pages of their own: they are drawn bare.
 */
export function Workspace({
  projectId,
  bar,
  sidebar,
  pdf,
  files,
  reviewCount: readCount,
  canReview,
  isOwner,
  canWrite,
  children,
}: {
  projectId: string;
  /** The app bar, drawn on the server (it holds the theme switch). */
  bar: ReactNode;
  sidebar: ReactNode;
  pdf: ReactNode;
  /** The paper's files when the frame was made, for the name of the file open. */
  files: PaperFile[];
  /** Open threads and proposed changes when the frame was made. */
  reviewCount: number;
  canReview: boolean;
  isOwner: boolean;
  canWrite: boolean;
  children: ReactNode;
}) {
  const segments = useSelectedLayoutSegments();
  const params = useParams<{ fileId?: string }>();
  const routeFileId = typeof params?.fileId === 'string' ? params.fileId : '';
  const editorPage = segments.length === 1;
  // Pages has the whole width: the editor says which view shows, and the PDF pane steps aside.
  const [view, setView] = useState(getView);
  useEffect(() => {
    // The editor below may have said already: its effects run before this one's.
    setView(getView());
    return onView(setView);
  }, []);

  // The file open, as the editor says (it registers itself) or else as the address says.
  const [editor, setEditor] = useState(() => activeEditor());
  useEffect(() => onActiveEditor(setEditor), []);
  const [listed, setListed] = useState<{ made: PaperFile[]; files: PaperFile[] } | null>(null);
  useEffect(
    () => onFiles(projectId, (next) => setListed({ made: files, files: next })),
    [projectId, files],
  );
  const known = listed?.made === files ? listed.files : files;
  const fileId = editor?.fileId || routeFileId;
  const filePath = editor?.path || known.find((f) => f.id === fileId)?.path || '';

  const [counted, setCounted] = useState<{ read: number; n: number } | null>(null);
  useEffect(() => {
    const take = (e: Event) => {
      const n = (e as CustomEvent<unknown>).detail;
      if (typeof n === 'number' && Number.isFinite(n) && n >= 0) setCounted({ read: readCount, n });
    };
    window.addEventListener(REVIEW_COUNT_EVENT, take);
    return () => window.removeEventListener(REVIEW_COUNT_EVENT, take);
  }, [readCount]);
  const reviewCount = counted?.read === readCount ? counted.n : readCount;

  // The papers list links "N open" to the editor with #review, and a mention's email links
  // ?thread=…#comments: the Review drawer opens on either, on that thread when one is named.
  useEffect(() => {
    if (!editorPage) return;
    const { hash, search } = window.location;
    const thread = new URLSearchParams(search).get('thread');
    if (hash === '#review') openDrawer({ mode: 'review' });
    else if (hash === '#comments' || thread)
      openDrawer({ mode: 'review', tab: 'comments', ...(thread ? { focusId: thread } : {}) });
  }, [editorPage]);

  if (!editorPage) return <>{children}</>;

  return (
    <main className="editor" data-ui="next">
      <KitProvider>
        <OverlayRoot>
          <a className="skip" href="#text">
            Skip to the text
          </a>
          {bar}
          <WorkspaceShell
            sidebar={sidebar}
            reviewCount={reviewCount}
            reviewDrawer={<div id="pw-review-drawer-host" className="pw-review-host" />}
            assistantDrawer={
              <AssistantPanel
                projectId={projectId}
                fileId={fileId}
                filePath={filePath}
                canReview={canReview}
                isOwner={isOwner}
                canWrite={canWrite}
              />
            }
            // The arrows belong to Source's divider: Pages has no divider, and drawn there they
            // floated over the paper. Pages shows the PDF over the page (the PDF button) instead.
            onSyncForward={
              view === 'pages'
                ? undefined
                : () => window.dispatchEvent(new CustomEvent(SYNC_FORWARD_EVENT))
            }
            onSyncBackward={
              view === 'pages'
                ? undefined
                : () => window.dispatchEvent(new CustomEvent(SYNC_BACKWARD_EVENT))
            }
          >
            <Panes text={children} pdf={pdf} view={view} />
          </WorkspaceShell>
        </OverlayRoot>
      </KitProvider>
    </main>
  );
}
