'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/utils';
import { activeEditor, openDrawer, type EditorSelectionContext } from '../lib/workspace-bus';
import { Icon, MessageSquare, Pencil, Sparkles } from './icon';
import { buttonVariants } from './ui/button';

export type SelectionMenuRect = {
  top: number;
  left: number;
  bottom: number;
  width: number;
  /**
   * Which selection it is, counted: it goes up each time the selection becomes another, the same
   * words selected again after anything else too. Escape puts the menu away until it has.
   */
  made: number;
};

export type SelectionMenuProps = {
  rect: SelectionMenuRect | null;
  getSelection?: () => EditorSelectionContext | null;
  canComment?: boolean;
  canPropose?: boolean;
  canAskAi?: boolean;
  onAction?: () => void;
  /**
   * Looks at the selection now and says its count. It can be ahead of `rect.made`: the menu is
   * told where the selection is once a frame, and the selection can have changed since.
   */
  selectionMade: () => number;
};

const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 8;

function clampPosition(
  rect: Omit<SelectionMenuRect, 'made'>,
  width: number,
  height: number,
): { left: number; top: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxTop = Math.max(VIEWPORT_MARGIN, vh - height - VIEWPORT_MARGIN);
  const maxLeft = Math.max(VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN);

  const idealTop = rect.top - height - ANCHOR_GAP;
  const top =
    idealTop >= VIEWPORT_MARGIN
      ? Math.min(idealTop, maxTop)
      : Math.max(VIEWPORT_MARGIN, Math.min(rect.bottom + ANCHOR_GAP, maxTop));

  const idealLeft = rect.left + rect.width / 2 - width / 2;
  const left = Math.max(VIEWPORT_MARGIN, Math.min(idealLeft, maxLeft));

  return { left, top };
}

/**
 * Non-blocking floating action bar anchored near non-empty selections in both Visual and Source
 * modes. Preserves the active editor selection via `onMouseDown` `preventDefault()`.
 */
export function SelectionMenu({
  rect,
  getSelection,
  canComment,
  canPropose,
  canAskAi,
  onAction,
  selectionMade,
}: SelectionMenuProps) {
  const barRef = useRef<HTMLDivElement>(null);

  const showComment = canComment !== false;
  const showPropose = canPropose !== false;
  const showAskAi = canAskAi !== false;
  const hasActions = showComment || showPropose || showAskAi;

  const rectKey = rect
    ? `${rect.top}:${rect.left}:${rect.bottom}:${rect.width}:${showComment ? 1 : 0}${showPropose ? 1 : 0}${showAskAi ? 1 : 0}`
    : null;

  // Escape puts the menu away for the selection there is when it is pressed, and for those before
  // it: until `rect.made` is past that one's count. Not for the selection the menu was last told
  // of: with Shift and an arrow and then Escape within a frame, that is the one before, and the
  // menu came back a frame later for the one Escape was pressed on. Nor for a place on the
  // screen: the page scrolled, or the text given the keyboard back, is not another selection.
  const [awayTo, setAwayTo] = useState(-1);
  const made = rect?.made ?? -1;

  const visible = Boolean(rect && rectKey && hasActions && made > awayTo);
  const [position, setPosition] = useState<{ key: string; left: number; top: number } | null>(null);

  const rectTop = rect?.top ?? 0;
  const rectLeft = rect?.left ?? 0;
  const rectBottom = rect?.bottom ?? 0;
  const rectWidth = Math.max(0, rect?.width ?? 0);

  useLayoutEffect(() => {
    if (!visible || !rectKey) return;
    const anchor = {
      top: rectTop,
      left: rectLeft,
      bottom: rectBottom,
      width: rectWidth,
    };
    const updatePosition = () => {
      const el = barRef.current;
      if (!el) return;
      const { left, top } = clampPosition(anchor, el.offsetWidth, el.offsetHeight);
      setPosition((prev) =>
        prev && prev.key === rectKey && prev.left === left && prev.top === top
          ? prev
          : { key: rectKey, left, top },
      );
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    return () => window.removeEventListener('resize', updatePosition);
  }, [visible, rectKey, rectTop, rectLeft, rectBottom, rectWidth]);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAwayTo(Math.max(made, selectionMade()));
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [visible, made, selectionMade]);

  if (!visible || !rect || !rectKey) return null;

  const readSelection = (): EditorSelectionContext | undefined =>
    getSelection?.() ?? activeEditor()?.selection(true) ?? undefined;

  const handleComment = () => {
    const selection = readSelection();
    openDrawer({
      mode: 'review',
      tab: 'comments',
      action: 'comment',
      ...(selection ? { selection } : {}),
    });
    onAction?.();
  };

  const handlePropose = () => {
    const selection = readSelection();
    openDrawer({
      mode: 'review',
      tab: 'changes',
      action: 'propose',
      ...(selection ? { selection } : {}),
    });
    onAction?.();
  };

  const handleAskAi = () => {
    const selection = readSelection();
    openDrawer({
      mode: 'assistant',
      action: 'review',
      ...(selection ? { selection } : {}),
    });
    onAction?.();
  };

  const handleToolbarKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const buttons = [...(barRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    if (buttons.length === 0) return;
    const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (currentIndex === -1) return;
    event.preventDefault();
    const step = event.key === 'ArrowRight' ? 1 : -1;
    const nextIndex = (currentIndex + step + buttons.length) % buttons.length;
    buttons[nextIndex]?.focus();
  };

  const resolvedPosition = position?.key === rectKey ? position : null;
  const buttonClass = cn(
    buttonVariants({ variant: 'ghost', size: 'sm' }),
    'px-2 text-[0.8125rem] font-medium text-popover-foreground hover:bg-muted hover:text-foreground',
  );

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label="Selection actions"
      aria-orientation="horizontal"
      data-slot="selection-menu"
      className="fixed z-50 flex max-w-[calc(100vw-1rem)] flex-wrap items-center gap-0.5 rounded-md border border-border bg-popover p-0.5 font-sans text-popover-foreground shadow-lift"
      style={
        resolvedPosition
          ? { left: `${resolvedPosition.left}px`, top: `${resolvedPosition.top}px` }
          : { left: `${VIEWPORT_MARGIN}px`, top: `${VIEWPORT_MARGIN}px`, visibility: 'hidden' }
      }
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={handleToolbarKeyDown}
    >
      {showComment && (
        <button
          type="button"
          className={buttonClass}
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleComment}
        >
          <Icon icon={MessageSquare} className="size-3.5 text-comment" />
          <span>Comment</span>
        </button>
      )}
      {showPropose && (
        <button
          type="button"
          className={buttonClass}
          onMouseDown={(e) => e.preventDefault()}
          onClick={handlePropose}
        >
          <Icon icon={Pencil} className="size-3.5 text-proposal" />
          <span>Suggest</span>
        </button>
      )}
      {showAskAi && (
        <button
          type="button"
          className={buttonClass}
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleAskAi}
        >
          <Icon icon={Sparkles} className="size-3.5 text-model" />
          <span>Ask AI</span>
        </button>
      )}
    </div>
  );
}

export default SelectionMenu;
