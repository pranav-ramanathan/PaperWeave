import type { ReactNode } from 'react';
import { Notice, type NoticeKind } from './notice';
import { SmallPage } from './small-page';

/**
 * The frame of a page that shows what a form would do and asks before it does it: rename or
 * delete a file, rename a label, hand a paper over, delete it, describe a data file, draw a chart,
 * the checks before submitting, two revisions side by side. A slip (components/small-page.tsx):
 * the question as its title, a sentence or two, blanks to fill in, and at its foot (`Foot`) the
 * one thing it does with the way back beside it. Set by next/slips.css; `.form-sheet` also takes
 * what next/pages.css has for the tables and lists of the longer pages.
 *
 * `back` is the way back for a page that has no foot: a quiet link at the head, after the title.
 * `danger`: the page asks "are you sure" of something that cannot be undone. Its button is ruled
 * and lettered in red, never filled (.claude/design/DESIGN.md).
 */
export function FormPage({
  title,
  back,
  children,
  wide = false,
  danger = false,
  before,
}: {
  title: ReactNode;
  back?: ReactNode;
  children?: ReactNode;
  wide?: boolean;
  danger?: boolean;
  /** Drawn first, ahead of the header (a page that looks again by itself). */
  before?: ReactNode;
}) {
  return (
    <SmallPage wide={wide} className={`form-sheet${danger ? ' danger' : ''}`}>
      {before}
      <header className="bar">
        <h1>{title}</h1>
        {back}
      </header>
      {children}
    </SmallPage>
  );
}

/**
 * The foot of a slip: the one button, then the way back as a link beside it. Inside the form, so
 * that the button is the form's.
 */
export function Foot({ children }: { children: ReactNode }) {
  return <div className="slip-foot">{children}</div>;
}

/**
 * What the page says about itself when something is wrong or has changed: the app's notice (the
 * words keep the role, so the tests and "Problem: " find them). `tone` is only the colour of the
 * rule at its left.
 */
export function Say({
  role,
  tone,
  children,
}: {
  role: 'alert' | 'status';
  tone?: NoticeKind;
  children: ReactNode;
}) {
  return (
    <Notice kind={tone ?? (role === 'alert' ? 'error' : 'info')} live={role}>
      {children}
    </Notice>
  );
}
