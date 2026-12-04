import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { VISUAL_SHORTCUTS } from '../visual';
import { altTool, hold, whereHeld, TOOL_KEYS } from './tools';

const TEXT = 'The record for the Kestrel site shows a signal.\n\nThe Heron site.';
const AFTER_KESTREL = TEXT.indexOf('Kestrel') + 'Kestrel'.length;

function text(src = TEXT) {
  const doc = new Y.Doc();
  const ytext = doc.getText('latex');
  ytext.insert(0, src);
  return ytext;
}

describe('the place the toolbar acts on (G1-F6)', () => {
  it('is where the caret was when nothing has changed', () => {
    const t = text();
    const held = hold(t, { anchor: AFTER_KESTREL, head: AFTER_KESTREL });
    expect(whereHeld(t, held)).toEqual({ anchor: AFTER_KESTREL, head: AFTER_KESTREL });
  });

  it('moves with what is typed before it, and stays before what is typed at it', () => {
    const t = text();
    const held = hold(t, { anchor: AFTER_KESTREL, head: AFTER_KESTREL });
    t.insert(0, 'New words. ');
    t.insert(AFTER_KESTREL + 'New words. '.length, ' typed by someone else');
    const at = whereHeld(t, held);
    expect(at).toEqual({
      anchor: AFTER_KESTREL + 'New words. '.length,
      head: AFTER_KESTREL + 'New words. '.length,
    });
    if (at === 'gone') throw new Error('gone');
    expect(t.toString().slice(0, at.head).endsWith('Kestrel')).toBe(true);
  });

  it('is gone when the text it stood by is deleted: the tool is refused, not put nearby', () => {
    const t = text();
    const held = hold(t, { anchor: AFTER_KESTREL, head: AFTER_KESTREL });
    // The paragraph is deleted by someone else while the toolbar has the keyboard.
    t.delete(0, TEXT.indexOf('\n\n'));
    expect(whereHeld(t, held)).toBe('gone');
  });

  it('is not gone when only text elsewhere is deleted', () => {
    const t = text();
    const held = hold(t, { anchor: AFTER_KESTREL, head: AFTER_KESTREL });
    t.delete(TEXT.indexOf('Heron'), 'Heron'.length);
    expect(whereHeld(t, held)).toEqual({ anchor: AFTER_KESTREL, head: AFTER_KESTREL });
  });

  it('keeps a selection to its own characters, either way round', () => {
    const t = text();
    const from = TEXT.indexOf('Kestrel');
    for (const [anchor, head] of [
      [from, AFTER_KESTREL],
      [AFTER_KESTREL, from],
    ]) {
      const held = hold(t, { anchor, head });
      expect(whereHeld(t, held)).toEqual({ anchor, head });
    }
    const held = hold(t, { anchor: from, head: AFTER_KESTREL });
    t.insert(from, 'the ');
    t.insert(AFTER_KESTREL + 'the '.length, 's');
    expect(whereHeld(t, held)).toEqual({ anchor: from + 4, head: AFTER_KESTREL + 4 });
    t.delete(from + 4, 1); // its first character
    expect(whereHeld(t, held)).toBe('gone');
  });

  it('a caret at the very start of the text stays there', () => {
    const t = text();
    const held = hold(t, { anchor: 0, head: 0 });
    t.insert(TEXT.length, ' More.');
    expect(whereHeld(t, held)).toEqual({ anchor: 0, head: 0 });
  });
});

describe("the toolbar's shortcuts on the page (G1-F6)", () => {
  it('binds every shortcut the toolbar advertises for a tool, to that tool', () => {
    const { undo, redo, compile, compileAlso, italic, ...asks } = VISUAL_SHORTCUTS;
    void [undo, redo, compile, compileAlso];
    expect(TOOL_KEYS[italic]).toBe('emph');
    for (const [tool, key] of Object.entries(asks)) expect(TOOL_KEYS[key], key).toBe(tool);
  });

  it('takes Alt+= and Alt+C as the visual view does, and nothing with another modifier', () => {
    const key = (k: string, more: Partial<KeyboardEvent> = {}) => ({
      key: k,
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      ...more,
    });
    expect(altTool(key('='))).toBe('equation');
    expect(altTool(key('c'))).toBe('citation');
    expect(altTool(key('r'))).toBe('reference');
    expect(altTool(key('c', { ctrlKey: true }))).toBeNull();
    expect(altTool(key('c', { altKey: false }))).toBeNull();
    expect(altTool(key('x'))).toBeNull();
  });
});
