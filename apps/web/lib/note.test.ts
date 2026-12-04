// The editor's line of news (note.ts): said, read, and heard only when it changes.
import { expect, test } from 'vitest';
import { noteStore } from './note';

test('a note is said, read back, and heard by whoever draws it, once per change', () => {
  const note = noteStore();
  expect(note.get()).toBe('');
  let heard = 0;
  const stop = note.subscribe(() => heard++);
  note.set('Line breaking: First fit.');
  expect(note.get()).toBe('Line breaking: First fit.');
  expect(heard).toBe(1);
  // The same words again draw nothing.
  note.set('Line breaking: First fit.');
  expect(heard).toBe(1);
  note.set('');
  expect(heard).toBe(2);
  stop();
  note.set('Unheard.');
  expect(heard).toBe(2);
  expect(note.get()).toBe('Unheard.');
});
