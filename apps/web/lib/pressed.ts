// Whether the person has pressed a key or the pointer on this page yet. The page notes it itself
// (PRESSED_FIRST in app/layout.tsx), from the moment it is read, before its other scripts have
// started: what comes with the page (Result.tsx) asks before it moves the keyboard.

/** The name on `window` under which the page notes the person's first press. */
export const PRESSED = '__paperweavePressed';

/** Whether the person has pressed a key or the pointer on this page since it was loaded. */
export function pressedYet(): boolean {
  return (window as unknown as Record<string, unknown>)[PRESSED] === true;
}
