import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { classFile, classLook, watchClass, type ClassFile } from './classlooks';

describe('classLook', () => {
  it('finds the checked-in look of every class that has one', async () => {
    for (const file of ['article', 'ieeetran', 'acmart', 'amsart'] as const) {
      const look = await classLook(file);
      expect(look, file).not.toBeNull();
      expect(look?.usable).toBe(true);
    }
  });
  it('names the file of a document class', () => {
    expect(classFile('\\documentclass[11pt]{article}')).toBe('article');
    expect(classFile('')).toBeNull();
  });

  // The cause: the view is made before the file's text has arrived, so the class read at the
  // first draw was nothing, and the page was drawn in the default look.
  it('finds the class when the text arrives after the view is made', () => {
    const doc = new Y.Doc();
    const text = doc.getText('t');
    const seen: (ClassFile | null | undefined)[] = [];
    const stop = watchClass(text, (f) => seen.push(f), undefined);
    expect(seen).toEqual([undefined]);
    text.insert(0, '\\documentclass{article}\n');
    expect(seen.at(-1)).toBe('article');
    // Yjs complains (console.error) of taking away a handler it does not have.
    const complaint = vi.spyOn(console, 'error').mockImplementation(() => {});
    stop();
    expect(complaint).not.toHaveBeenCalled();
    complaint.mockRestore();
  });
  it('says no class for an empty file that has arrived, and reads it again when it fills', () => {
    const text = new Y.Doc().getText('t');
    const seen: (ClassFile | null | undefined)[] = [];
    watchClass(text, (f) => seen.push(f), null);
    expect(seen).toEqual([null]);
    text.insert(0, '\\documentclass[twocolumn]{IEEEtran}');
    expect(seen.at(-1)).toBe('ieeetran');
  });
  it('stops watching once there is a text, so that typing does not change the look', () => {
    const text = new Y.Doc().getText('t');
    const seen: unknown[] = [];
    watchClass(text, (f) => seen.push(f), undefined);
    text.insert(0, '\\documentclass{article}');
    const n = seen.length;
    text.insert(0, '% a comment\n');
    expect(seen.length).toBe(n);
  });
});
