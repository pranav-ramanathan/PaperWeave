'use client';

import { useEffect, useState } from 'react';
import { Ellipsis } from './icon';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip';
import { useWorkspacePanels } from './workspace-shell';

/**
 * The editor's app bar below 721 px (`AppBar`'s `more`): the controls that do not fit one row,
 * as one menu. It does what the bar's own buttons do (the same panel state, the same links), so
 * the page keeps one source of truth: Files, Review and Assistant are toggles (checked while
 * open), History is the link. The version switcher is on the History page, one step further.
 * Only mounted open: nothing here renders per keystroke.
 */
export function AppBarMore({
  historyHref,
  reviewCount,
}: {
  historyHref: string;
  reviewCount?: number;
}) {
  const panels = useWorkspacePanels();
  // The server's count until the Review panel reports the open file's total (as the Review pill).
  const [live, setLive] = useState<number | null>(null);
  useEffect(() => {
    const take = (event: Event) => {
      const n = (event as CustomEvent<unknown>).detail;
      if (typeof n === 'number' && Number.isFinite(n) && n >= 0) setLive(n);
    };
    window.addEventListener('paperweave:review-count', take);
    return () => window.removeEventListener('paperweave:review-count', take);
  }, []);
  const count = typeof reviewCount === 'number' ? (live ?? reviewCount) : undefined;

  return (
    <DropdownMenu>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="icon" aria-label="More">
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>More</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuCheckboxItem
          checked={panels.sidebarOpen}
          onCheckedChange={() => panels.toggleSidebar()}
        >
          Files
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={panels.drawerMode === 'review'}
          onCheckedChange={() => panels.toggleDrawer('review')}
        >
          Review{typeof count === 'number' ? ` (${count})` : ''}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={panels.drawerMode === 'assistant'}
          onCheckedChange={() => panels.toggleDrawer('assistant')}
        >
          Assistant
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href={historyHref}>History</a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
