'use client';

import { useParams } from 'next/navigation';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Check, ChevronDown, GitBranch } from './icon';

/** One place to switch to: "main" (the paper itself) or one of its versions. */
export type VersionChoice = {
  id: string;
  label: string;
  current: boolean;
  /** Where the entry leads, when it is not the same kind of page of that version (the editor). */
  href?: string;
};

/**
 * Which version of the paper this page is about, and the way to another: "main" first, then the
 * versions, each a plain link to the same kind of page of that version (`page` is the path after
 * the paper's address: "" for the paper page, "/history" for its history). The switcher is one
 * button (one tab stop) that opens a menu of links; the version in view is marked in words as well
 * as by the check mark, as everywhere. Only drawn when versions are turned on (the page decides).
 * Starting a version is on the history page, where the revisions are; the last entry leads there.
 */
export function VersionMenu({
  choices,
  page,
  paper,
  merge = false,
  sameFile,
}: {
  choices: VersionChoice[];
  page: '' | '/history';
  /** The address of "main", for the link to where versions are made. */
  paper: string;
  /** Whether this person may merge (owner and editors): the entries that lead to the merge page. */
  merge?: boolean;
  /**
   * In the editor: for each file of this paper, the same file in each version (by paper). The
   * entries then lead to the open file there, when that version has it.
   */
  sameFile?: Record<string, Record<string, string>>;
}) {
  const { fileId } = useParams<{ fileId?: string }>();
  const there = sameFile && fileId ? sameFile[fileId] : undefined;
  const hrefOf = (c: VersionChoice) =>
    c.href ??
    (there?.[c.id] ? `/projects/${c.id}/files/${there[c.id]}` : `/projects/${c.id}${page}`);
  const here = choices.find((c) => c.current)?.label ?? 'main';
  // On a version: the way to merge it into main, and to bring it up to date from main.
  const version = merge ? choices.find((c) => c.current && c.id !== paper) : undefined;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="max-w-[16rem]">
          <GitBranch aria-hidden="true" />
          Version: {here}
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuLabel>Switch version</DropdownMenuLabel>
        {choices.map((c) => (
          <DropdownMenuItem key={c.id} asChild>
            <a
              href={hrefOf(c)}
              aria-current={c.current ? 'true' : undefined}
              className="flex w-full items-center gap-2"
            >
              <span className="inline-block size-4 shrink-0" aria-hidden="true">
                {c.current && <Check />}
              </span>
              {c.label}
              {c.current && <span className="sr-only"> (this one)</span>}
            </a>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        {version && (
          <>
            <DropdownMenuItem asChild>
              <a href={`/projects/${paper}/versions/${version.id}/merge`}>Merge into main</a>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a href={`/projects/${paper}/versions/${version.id}/merge?direction=up`}>
                Bring up to date from main
              </a>
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuItem asChild>
          <a href={`/projects/${paper}/history#versions`}>All versions</a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
