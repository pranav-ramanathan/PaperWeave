import type { EditorView } from '@tiptap/pm/view';

/** Read browser selection changes before the event that normally tells ProseMirror about them. */
export function readScreen(view: EditorView) {
  const observer = (view as unknown as { domObserver: { forceFlush(): void; flush(): void } })
    .domObserver;
  // Flush pending input first, then read the caret if there was no pending input.
  observer.forceFlush();
  observer.flush();
}
