// The editor's one line of news in its toolbar: what an action did, or why it did not. A store
// of its own, drawn by a component of its own (FileEditor.tsx `Note`): as the editor's state, a
// message drew the whole editor again (its toolbar, its panels), 50 to 100 ms of CPU on CI, in the
// task of the key that said it (Pages' line breaker switch says which breaker is on).

export type NoteStore = {
  get(): string;
  /** Say this; saying what is said already changes nothing. */
  set(next: string): void;
  /** Be told each time it changes; returns how to stop. */
  subscribe(heard: () => void): () => void;
};

export function noteStore(): NoteStore {
  let now = '';
  const heard = new Set<() => void>();
  return {
    get: () => now,
    set(next) {
      if (next === now) return;
      now = next;
      for (const tell of [...heard]) tell();
    },
    subscribe(tell) {
      heard.add(tell);
      return () => void heard.delete(tell);
    },
  };
}
