'use client';
import { type ReactNode, useEffect, useRef, useSyncExternalStore } from 'react';
import { useKit } from '../components/kit';
import { pressedYet } from '../lib/pressed';
import { cn } from '../lib/utils';

const nothing = () => () => {};
const isBrowser = () => true;
const isServer = () => false;

/**
 * What a form on the page said, taken from the address. It has the keyboard when it appears or
 * says something new, so the next Tab goes on from the form that was sent. Next leaves focus alone
 * on a navigation. Where the page has the kit it is drawn as a notice (components/notice.tsx): a
 * problem is a line with a 2 px rule at its left, anything else is plain quiet text. The words are
 * still the live region, and the one that has the keyboard.
 *
 * A line that comes with the page is on the screen before the page's scripts start, and the person
 * may have pressed a key or the pointer by then: it does not take the keyboard from them. Taking it
 * scrolls the line into view, so a press begun further down was let go over whatever the scroll
 * had brought under the pointer, and a file's Rename pressed so opened nothing. The scripts can
 * even start in that press: React makes the page live before it hands the press on.
 */
export default function Result(props: { children: ReactNode; alert?: boolean }) {
  const line = useRef<HTMLParagraphElement>(null);
  const last = useRef('');
  const next = useKit();
  // True in the render that takes over the page's HTML as it came (hydration), false in one made
  // in the browser, such as the answer to a form with a server action.
  const withPage = !useSyncExternalStore(nothing, isBrowser, isServer);
  useEffect(() => {
    const text = line.current?.textContent ?? '';
    if (text !== last.current && !(withPage && pressedYet())) line.current?.focus();
    last.current = text;
  });
  return (
    <p
      role={props.alert ? 'alert' : 'status'}
      tabIndex={-1}
      ref={line}
      className={
        next
          ? cn(
              'said py-1 outline-hidden [overflow-wrap:anywhere]',
              props.alert
                ? 'border-l-2 border-l-finding-line pl-3 text-foreground'
                : 'text-muted-foreground',
            )
          : undefined
      }
    >
      {props.children}
    </p>
  );
}
