'use client';

import {
  CheckSquare,
  Download,
  FileArchive,
  FileText,
  History,
  LayoutGrid,
  Menu,
  Pencil,
  Settings,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from '../app/Go';
import { cn } from '../lib/utils';
import { getWordCount, onDiagnostics, onWordCount } from '../lib/workspace-bus';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Input } from './ui/input';

export type ExportMenuProps = {
  projectId: string;
  /** Whether the user may export source/review ZIPs (owner or editor). Defaults to true. */
  canExport?: boolean;
  /** ID of the latest successful PDF build, if known by the caller. */
  latestBuildId?: string | null;
  /** Explicit URL for downloading the latest built PDF, if known by the caller. */
  pdfUrl?: string | null;
  /** Callback to open SettingsModal; dispatches `paperweave:open-settings` if omitted. */
  onOpenSettings?: () => void;
  className?: string;
};

/**
 * Overleaf-style top-left project Menu (`DropdownMenu` mounted in `OverlayRoot`):
 * Source ZIP, ZIP with review data, latest PDF, Submit check, History, Word Count, Settings,
 * and Full Paper Overview.
 */
export function ExportMenu({
  projectId,
  canExport = true,
  latestBuildId,
  pdfUrl,
  onOpenSettings,
  className,
}: ExportMenuProps) {
  const [wordCount, setWordCount] = useState<number | null>(() => getWordCount());
  const [fetchedBuildId, setFetchedBuildId] = useState<string | null>(null);

  useEffect(() => {
    setWordCount(getWordCount());
    return onWordCount(setWordCount);
  }, []);

  const refreshLatestPdf = useCallback(async () => {
    if (pdfUrl || latestBuildId) return;
    try {
      const res = await fetch(`/projects/${encodeURIComponent(projectId)}/builds`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json().catch(() => null)) as {
        lastGood?: { id?: string | null } | null;
      } | null;
      setFetchedBuildId(data?.lastGood?.id ?? null);
    } catch {
      // Ignore transient polling failures in menu status lookup.
    }
  }, [projectId, pdfUrl, latestBuildId]);

  useEffect(() => {
    void refreshLatestPdf();
    return onDiagnostics(() => {
      void refreshLatestPdf();
    });
  }, [refreshLatestPdf]);

  const resolvedBuildId = latestBuildId ?? fetchedBuildId;
  const resolvedPdfUrl =
    pdfUrl ??
    (resolvedBuildId
      ? `/projects/${encodeURIComponent(projectId)}/builds/${encodeURIComponent(resolvedBuildId)}/pdf`
      : null);

  const encodedId = encodeURIComponent(projectId);

  const handleOpenSettings = () => {
    if (onOpenSettings) {
      onOpenSettings();
    } else if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('paperweave:open-settings'));
    }
  };

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) void refreshLatestPdf();
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn('gap-1.5', className)}
          aria-label="Menu"
        >
          <Menu className="size-4" aria-hidden="true" />
          <span>Menu</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-64">
        <DropdownMenuLabel>Download</DropdownMenuLabel>
        <DropdownMenuGroup>
          {canExport && (
            <>
              <DropdownMenuItem asChild>
                <a href={`/projects/${encodedId}/export`} download>
                  <FileArchive aria-hidden="true" />
                  <span>Download source ZIP</span>
                </a>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <a href={`/projects/${encodedId}/export?review=1`} download>
                  <FileArchive aria-hidden="true" />
                  <span>Download ZIP with review data</span>
                </a>
              </DropdownMenuItem>
            </>
          )}
          {resolvedPdfUrl ? (
            <DropdownMenuItem asChild>
              <a href={resolvedPdfUrl} download target="_blank" rel="noreferrer">
                <Download aria-hidden="true" />
                <span>Download PDF</span>
              </a>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem disabled title="Build the paper first to download a PDF">
              <Download aria-hidden="true" />
              <span>Download PDF</span>
              <DropdownMenuShortcut>Not built</DropdownMenuShortcut>
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>

        <DropdownMenuSeparator />

        <DropdownMenuGroup>
          <DropdownMenuItem asChild>
            <Link prefetch={false} href={`/projects/${encodedId}/submit`}>
              <CheckSquare aria-hidden="true" />
              <span>Check before submitting</span>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link prefetch={false} href={`/projects/${encodedId}/history`}>
              <History aria-hidden="true" />
              <span>History</span>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={(e) => e.preventDefault()}>
            <FileText aria-hidden="true" />
            <span>Word count</span>
            <DropdownMenuShortcut>
              {wordCount === null ? '—' : `${wordCount.toLocaleString()} words`}
            </DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={handleOpenSettings}>
            <Settings aria-hidden="true" />
            <span>Settings</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />

        <DropdownMenuItem asChild>
          <Link prefetch={false} href={`/projects/${encodedId}/overview`}>
            <LayoutGrid aria-hidden="true" />
            <span>Full paper overview</span>
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export type InlineProjectTitleProps = {
  projectId: string;
  name: string;
  isOwner: boolean;
  onRenamed?: (newName: string) => void;
  className?: string;
};

/**
 * Displays the paper title in the workspace header. When `isOwner` is true, clicking activates
 * an inline input that saves via `PATCH /projects/[id]/settings` on Enter or blur, and cancels
 * on Escape.
 */
export function InlineProjectTitle({
  projectId,
  name,
  isOwner,
  onRenamed,
  className,
}: InlineProjectTitleProps) {
  const router = useRouter();
  const [displayName, setDisplayName] = useState(name);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const cancellingRef = useRef(false);
  const committingRef = useRef(false);

  useEffect(() => {
    setDisplayName(name);
    if (!editing) setDraft(name);
  }, [name, editing]);

  useEffect(() => {
    if (!editing) return;
    const el = inputRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, [editing]);

  const startEditing = () => {
    if (!isOwner || saving) return;
    cancellingRef.current = false;
    setDraft(displayName);
    setError(null);
    setEditing(true);
  };

  const cancelEditing = () => {
    cancellingRef.current = true;
    setDraft(displayName);
    setError(null);
    setEditing(false);
  };

  const commit = async () => {
    if (committingRef.current || cancellingRef.current) return;
    const trimmed = draft.trim();
    if (!trimmed || trimmed === displayName) {
      setDraft(displayName);
      setError(null);
      setEditing(false);
      return;
    }

    committingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/projects/${encodeURIComponent(projectId)}/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      const body = (await res.json().catch(() => null)) as {
        name?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        setError(body?.error ?? 'Could not rename paper. Check the title and try again.');
        return;
      }
      const nextName = body?.name ?? trimmed;
      setDisplayName(nextName);
      setDraft(nextName);
      setEditing(false);
      onRenamed?.(nextName);
      router.refresh();
    } catch {
      setError('Could not rename paper. Check your connection and try again.');
    } finally {
      committingRef.current = false;
      setSaving(false);
    }
  };

  if (!isOwner) {
    return (
      <span
        className={cn(
          'min-w-0 font-medium whitespace-normal [overflow-wrap:anywhere] text-foreground',
          className,
        )}
        title={displayName}
      >
        {displayName}
      </span>
    );
  }

  if (editing) {
    return (
      <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
        <Input
          ref={inputRef}
          type="text"
          value={draft}
          maxLength={200}
          disabled={saving}
          aria-label="Paper title"
          aria-invalid={Boolean(error) || undefined}
          className={cn(
            'min-h-7 h-7 min-w-[10rem] max-w-[24rem] px-2 py-0.5 text-sm font-medium',
            className,
          )}
          onChange={(e) => {
            setDraft(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              cancelEditing();
            } else if (e.key === 'Enter') {
              e.preventDefault();
              void commit();
            }
          }}
          onBlur={() => {
            if (cancellingRef.current) {
              cancellingRef.current = false;
              return;
            }
            void commit();
          }}
        />
        {error && (
          <span role="alert" className="text-xs font-medium text-destructive">
            {error}
          </span>
        )}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={startEditing}
      title="Click to rename paper"
      aria-label={`Rename paper ${displayName}`}
      className={cn(
        'group inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left font-medium text-foreground transition-colors hover:bg-muted',
        className,
      )}
    >
      <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{displayName}</span>
      <Pencil
        className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
        aria-hidden="true"
      />
    </button>
  );
}

export default ExportMenu;
