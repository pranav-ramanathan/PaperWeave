import { watchSaved } from '@paperweave/bridge';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { unsavedFlag } from './unsaved';

describe('unsavedFlag', () => {
  it('is told of a change at once, in the call that made it, and not again for the same answer', () => {
    const flag = unsavedFlag();
    const seen: boolean[] = [];
    flag.subscribe(() => seen.push(flag.get()));
    flag.set(true);
    // Read straight after the call: nothing is left for later.
    expect(seen).toEqual([true]);
    flag.set(true);
    flag.set(false);
    flag.set(false);
    expect(seen).toEqual([true, false]);
  });

  it('stops telling one that has stopped listening', () => {
    const flag = unsavedFlag();
    const told = vi.fn();
    flag.subscribe(told)();
    flag.set(true);
    expect(told).not.toHaveBeenCalled();
    expect(flag.get()).toBe(true);
  });
});

// The editor's save status, as FileEditor wires it: watchSaved says, the flag holds. What the
// status line reads must be the server's last word at every moment, not a moment later.
describe('the save status as the editor keeps it', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const editor = () => {
    const doc = new Y.Doc();
    const flag = unsavedFlag();
    const asked: { n: number; saved: string }[] = [];
    const saving = watchSaved(doc, {
      send: (q) => void asked.push(JSON.parse(q)),
      ready: () => true,
      say: (unsaved) => flag.set(unsaved),
    });
    const type = (s: string) => doc.transact(() => doc.getText('t').insert(0, s));
    return { flag, saving, asked, type };
  };

  it('says "not saved" from the first key until the server has said yes, and no longer', () => {
    const { flag, saving, asked, type } = editor();
    expect(flag.get()).toBe(false);
    type('%');
    // Not after a render or a timer: in the key's own call.
    expect(flag.get()).toBe(true);
    vi.advanceTimersByTime(300);
    expect(asked).toHaveLength(1);
    // Still unconfirmed while the question is out.
    expect(flag.get()).toBe(true);
    saving.answered({ n: asked[0].n, saved: true });
    expect(flag.get()).toBe(false);
  });

  it('a yes to an older question leaves a later key unsaved', () => {
    const { flag, saving, asked, type } = editor();
    type('a');
    vi.advanceTimersByTime(300);
    type('b');
    saving.answered({ n: asked[0].n, saved: true });
    expect(flag.get()).toBe(true);
  });
});
