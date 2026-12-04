// Whether an editor holds edits the server has not confirmed (`watchSaved` in @paperweave/bridge),
// kept where the status line reads it at once.
//
// It was the editor's state, set as a transition so that the key that changed it did not draw the
// whole editor again (#419). A transition is drawn when React gets round to it: on a busy page,
// a second or more after the key. Meanwhile the page said "All edits saved." over an edit the
// server did not have yet, and when access was taken away the words "What you typed here was not
// saved" were decided by whichever answer React had drawn, not by the last one. Read with
// useSyncExternalStore it is drawn in the key's own task, and only the status line, which alone
// reads it, is drawn again.

export type Unsaved = {
  /** Whether there are edits here that the server has not confirmed. */
  get(): boolean;
  /** Said by `watchSaved` at every change here and at the server's yes. */
  set(unsaved: boolean): void;
  /** Be told when it changes, not at every key. Returns how to stop. */
  subscribe(told: () => void): () => void;
};

export function unsavedFlag(): Unsaved {
  let now = false;
  const listeners = new Set<() => void>();
  return {
    get: () => now,
    set(unsaved) {
      if (unsaved === now) return;
      now = unsaved;
      for (const tell of [...listeners]) tell();
    },
    subscribe(told) {
      listeners.add(told);
      return () => void listeners.delete(told);
    },
  };
}
