'use client';
import type { LucideIcon } from 'lucide-react';
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Ellipsis, Icon } from '../../../../../components/icon';
import { onReadingChoice, readingChoice, setReadingChoice } from '../../../../../lib/pages/slices';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '../../../../../components/ui/dropdown-menu';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../../../../../components/ui/tooltip';

/** A tool put away in the "More tools" menu because the row has no room for it. */
type Away = { name: string; shortcut?: string; button: HTMLButtonElement };

/** Whether a button is drawn (not put away, not hidden). */
const drawn = (b: HTMLElement) => b.getClientRects().length > 0;
/**
 * A button of the row: drawn, and not in a part that opens from it and is reached with Tab (the
 * page's details, `data-toolbar-apart`: PagesView), which is not on the row.
 */
const ofRow = (b: HTMLElement) => drawn(b) && !b.closest('[data-toolbar-apart]');

/** What the "More tools" button needs from its toolbar. */
const Overflow = createContext<{
  away: Away[];
  more: RefObject<HTMLButtonElement | null>;
  chosen: RefObject<boolean>;
} | null>(null);

/**
 * A row of buttons that is one Tab stop (the WAI-ARIA toolbar pattern): Left and Right move
 * along it and go round at the ends, Home and End go to its ends, and Tab comes back to the
 * button that was left.
 *
 * The row stays one row: where the pane is too narrow for every tool (a drawer open, a phone,
 * large text) the last tools go into the "More tools" menu (`ToolbarMore`, placed where the page
 * puts it), `keep` tools last, and come back as the pane widens. Nothing is ever out of reach.
 *
 * Escape on a button calls `onEscape`: the editor gives the keyboard back to the text (G1-F17).
 */
export default function Toolbar(props: {
  label: string;
  onEscape?: () => void;
  children: ReactNode;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const stop = useRef<HTMLButtonElement | null>(null);
  const [away, setAway] = useState<Away[]>([]);
  /** Which tools there are, as last laid out: the row is laid out again when it changes. */
  const toolsKey = useRef('');
  /** Whether a tool was chosen from the menu: then the tool, not the menu, says where focus goes. */
  const chosen = useRef(false);
  const buttons = () =>
    [...(bar.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])].filter(
      ofRow,
    );
  /** Exactly one button is a Tab stop: the last one used, or the first if that one has gone. */
  const settle = (now?: HTMLButtonElement) => {
    const all = buttons();
    if (now && all.includes(now)) stop.current = now;
    if (!stop.current || !all.includes(stop.current)) stop.current = all[0] ?? null;
    for (const b of all) b.tabIndex = b === stop.current ? 0 : -1;
  };
  /** Put away as few tools as it takes for every button to be on the first row. */
  const fit = () => {
    const row = bar.current;
    const menu = more.current;
    if (!row || !menu) return;
    const tools = [...row.querySelectorAll<HTMLButtonElement>('button[data-tool]')];
    for (const t of tools) delete t.dataset.overflow;
    const oneRow = () => {
      const shown = [...row.querySelectorAll<HTMLButtonElement>('button')].filter(ofRow);
      const top = Math.min(...shown.map((b) => b.getBoundingClientRect().top));
      return shown.every((b) => b.getBoundingClientRect().top - top < 4);
    };
    menu.hidden = true;
    const out: HTMLButtonElement[] = [];
    if (!oneRow()) {
      menu.hidden = false;
      const order = [
        ...tools.filter((t) => t.dataset.keep === undefined).reverse(),
        ...tools.filter((t) => t.dataset.keep !== undefined).reverse(),
      ];
      for (const t of order) {
        if (oneRow()) break;
        t.dataset.overflow = '';
        out.push(t);
      }
    }
    setAway(
      tools
        .filter((t) => out.includes(t))
        .map((t) => ({
          name: t.textContent ?? '',
          shortcut: t.dataset.shortcut || undefined,
          button: t,
        })),
    );
    settle();
  };
  // After every draw: buttons come and go with the view and with what the person may do.
  useLayoutEffect(() => {
    const names = [...(bar.current?.querySelectorAll('button[data-tool]') ?? [])]
      .map((t) => t.textContent)
      .join('|');
    if (names !== toolsKey.current) {
      toolsKey.current = names;
      fit();
    } else settle();
  });
  // And as the pane is made wider or narrower.
  useEffect(() => {
    const row = bar.current;
    if (!row || typeof ResizeObserver === 'undefined') return;
    let width = row.clientWidth;
    const watch = new ResizeObserver(() => {
      if (row.clientWidth === width) return;
      width = row.clientWidth;
      fit();
    });
    watch.observe(row);
    // Pages can add or remove a row action without resizing the pane.
    const actions = new MutationObserver((changes) => {
      if (
        changes.some(
          ({ target, type, oldValue }) =>
            target instanceof HTMLButtonElement &&
            target.parentElement?.matches('.pages-slot .pages-bar') &&
            (type === 'childList' || target.hidden !== (oldValue !== null)),
        )
      )
        fit();
    });
    actions.observe(row, {
      subtree: true,
      childList: true,
      attributeFilter: ['hidden'],
      attributeOldValue: true,
    });
    return () => {
      watch.disconnect();
      actions.disconnect();
    };
  }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const all = buttons();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    if (e.key === 'Escape' && props.onEscape) {
      e.preventDefault();
      props.onEscape();
      return;
    }
    const to = {
      ArrowRight: (at + 1) % all.length,
      ArrowLeft: (at - 1 + all.length) % all.length,
      Home: 0,
      End: all.length - 1,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault(); // or the page scrolls
    all[to].focus(); // the focus handler makes it the stop
  };
  const row = (
    <div
      className="toolbar"
      role="toolbar"
      aria-label={props.label}
      ref={bar}
      onKeyDown={onKeyDown}
      onFocus={(e) => e.target instanceof HTMLButtonElement && settle(e.target)}
    >
      <Overflow.Provider value={{ away, more, chosen }}>{props.children}</Overflow.Provider>
    </div>
  );
  // Tooltips (the icon buttons') share one provider; it draws nothing itself.
  return <TooltipProvider>{row}</TooltipProvider>;
}

/**
 * The "More tools" button of a `Toolbar`: a menu of the tools the row has no room for, each with
 * its shortcut. Drawn only while some are put away. Choosing one is pressing its button.
 */
export function ToolbarMore() {
  const apple = useApple();
  const overflow = useContext(Overflow);
  if (!overflow) return null;
  const { away, more, chosen } = overflow;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" ref={more} className="toolbar-more" hidden={away.length === 0}>
          <Icon icon={Ellipsis} />
          <span className="sr-only">More tools</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-48"
        onCloseAutoFocus={(e) => {
          if (chosen.current) e.preventDefault();
          chosen.current = false;
        }}
      >
        {away.map((t) => (
          <DropdownMenuItem
            key={t.name}
            onSelect={() => {
              chosen.current = true;
              t.button.click();
            }}
          >
            {t.name}
            {t.shortcut && (
              <DropdownMenuShortcut>{shortcutLabel(t.shortcut, apple)}</DropdownMenuShortcut>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Whether this browser runs on an Apple system, where Mod is Command and Alt is Option. */
export function isApple(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
    navigator.platform ??
    '';
  return /mac|iphone|ipad|ipod/i.test(platform || navigator.userAgent);
}

const never = () => () => {};
/**
 * `isApple()` as React state: false while the server draws the page and while it is hydrated
 * (so both draw the same), the browser's own answer after.
 */
export function useApple(): boolean {
  return useSyncExternalStore(never, isApple, () => false);
}

const APPLE_KEY: Record<string, string> = {
  Mod: '\u2318',
  Ctrl: '\u2303',
  Alt: '\u2325',
  Shift: '\u21e7',
  Enter: '\u21a9',
};

/**
 * A shortcut written as `Mod+B`, `Alt+=` or `Mod+Shift+Z`, as this platform's keyboard says it:
 * `\u2318B` on a Mac, `Ctrl+B` elsewhere.
 */
export function shortcutLabel(shortcut: string, apple: boolean): string {
  const parts = shortcut
    .split('+')
    .map((k, i, all) => (k === '' && i === all.length - 1 ? '+' : k));
  return apple
    ? parts.map((k) => APPLE_KEY[k] ?? k).join('')
    : parts.map((k) => (k === 'Mod' ? 'Ctrl' : k)).join('+');
}

/** The same shortcut for `aria-keyshortcuts`: Mod is either Control or Meta, both are listed. */
export function ariaShortcut(shortcut: string): string {
  const keys = shortcut.replace(/\bCtrl\b/g, 'Control');
  return keys.includes('Mod')
    ? `${keys.replace(/\bMod\b/g, 'Control')} ${keys.replace(/\bMod\b/g, 'Meta')}`
    : keys;
}

/**
 * One button of the toolbar: an icon button. The words stay in it as hidden text (so the
 * accessible name is the words), and a tooltip says the name and the shortcut on hover and on
 * keyboard focus. `shortcut` is written once, as `Mod+B` (see `shortcutLabel`): the tooltip says
 * it the way this platform does, and `aria-keyshortcuts` lists it.
 */
export function Tool(props: {
  name: string;
  icon: LucideIcon;
  onClick: () => void;
  shortcut?: string;
  /** Kept on the row longest when there is no room (put in the "More tools" menu last). */
  keep?: boolean;
}) {
  const apple = useApple();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={props.onClick}
          data-tool=""
          data-keep={props.keep ? '' : undefined}
          data-shortcut={props.shortcut}
          aria-keyshortcuts={props.shortcut ? ariaShortcut(props.shortcut) : undefined}
        >
          <Icon icon={props.icon} />
          <span className="sr-only">{props.name}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent>
        {props.name}
        {props.shortcut && <kbd>{shortcutLabel(props.shortcut, apple)}</kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The Pages toolbar's "Reading layout" choice: the pages off, the text as one column that wraps
 * to the window (the same layout a narrow window or 400% zoom gets by itself, WCAG 1.4.10).
 */
export function ReadingLayoutButton() {
  const on = useSyncExternalStore(onReadingChoice, readingChoice, () => false);
  return (
    <button type="button" aria-pressed={on} onClick={() => setReadingChoice(!on)}>
      Reading layout
    </button>
  );
}
