'use client';

import { type ReactElement, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react';
import { cn } from '../lib/utils';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip';

export type PdfToolbarProps = {
  /** Whether the current user may trigger compilation (owners/editors). */
  canBuild: boolean;
  /** Whether a build is currently queued or running. */
  compiling: boolean;
  /** Trigger an immediate compile. */
  onCompile: () => void;
  /** Whether automatic compile on edit is enabled. */
  autoBuild: boolean;
  /** Toggle automatic compile on edit. */
  onToggleAutoBuild: (next: boolean) => void;
  /** Latest build ID; gates rendering of the build log link. */
  latestBuildId?: string | null;
  /** URL for the latest build log (`target="_blank"`). */
  logUrl?: string | null;
  /** URL for the last good compiled PDF; gates Download PDF and Open in new tab. */
  pdfUrl?: string | null;
  /** Filename used by the `download` attribute on the Download PDF link. */
  pdfDownloadName?: string;
  /** Number of compile errors in the latest build. */
  errorCount: number;
  /** Number of warnings in the latest build. */
  warningCount: number;
  /** Whether the collapsible diagnostics drawer is currently open. */
  diagnosticsOpen: boolean;
  /** Toggle the collapsible diagnostics drawer. */
  onToggleDiagnostics: () => void;
  /** Optional ID of the diagnostics drawer for `aria-controls`. */
  diagnosticsId?: string;
  /** ISO timestamp or formatted time of the latest completed PDF build. */
  lastBuiltAt?: string | null;
  /** Whether the displayed PDF is behind the latest source edits. */
  stale?: boolean;
  /** Current zoom display label (e.g. `"100%"` or `"125%"`). */
  zoomLabel: string;
  /** Zoom out one step. */
  onZoomOut: () => void;
  /** Zoom in one step. */
  onZoomIn: () => void;
  /** Reset zoom to fit pane width. */
  onFitWidth: () => void;
  /** Whether zooming out is available. */
  canZoomOut?: boolean;
  /** Whether zooming in is available. */
  canZoomIn?: boolean;
  /** Whether the viewer is already at fit-width zoom. */
  isFitWidth?: boolean;
  /** Optional SyncTeX backward-sync handler (`Jump to source`). */
  onSyncToSource?: () => void;
  /** Whether SyncTeX jump-to-source is currently enabled. */
  canSyncToSource?: boolean;
  /** Optional additional class names for the toolbar container. */
  className?: string;
};

function formatLastBuilt(value?: string | null): string {
  if (!value) return 'Not compiled yet';
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  try {
    return new Date(parsed).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return value;
  }
}

const COMPACT_ACTION_CLASS =
  'inline-flex min-h-8 items-center justify-center gap-1 rounded-md border border-transparent px-1.5 py-0.5 text-xs font-medium text-foreground whitespace-nowrap transition-colors duration-(--pw-fast) hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-disabled:pointer-events-none aria-disabled:opacity-45 [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:min-w-10';

const ICON_LINK_CLASS =
  'inline-flex min-h-8 min-w-8 items-center justify-center rounded-md border border-transparent px-1.5 py-0.5 text-xs font-medium text-foreground no-underline whitespace-nowrap transition-colors duration-(--pw-fast) hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:min-w-10';

/** A tooltip on an icon button: the name, and the shortcut when it has one. The button keeps its own `aria-label`. */
function Tip({ label, keys, children }: { label: string; keys?: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>
        {label}
        {keys && <kbd>{keys}</kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

/** A 1 px line between two groups of the toolbar. */
const Sep = () => (
  <span role="separator" aria-orientation="vertical" className="h-5 w-px shrink-0 bg-border" />
);

/**
 * Compact single-row (~40px / 2.5rem) Overleaf-style PDF pane toolbar:
 * split `[Recompile ▾]` button, clickable diagnostics badge, `Logs`, `Download PDF`,
 * `Open in new tab`, optional SyncTeX `←` button, and zoom cluster (`- 100% + Fit`).
 * Uses `flex-wrap` so controls never overlap or clip at narrow widths or 200% text scaling.
 */
export function PdfToolbar({
  canBuild,
  compiling,
  onCompile,
  autoBuild,
  onToggleAutoBuild,
  latestBuildId,
  logUrl,
  pdfUrl,
  pdfDownloadName = 'paper.pdf',
  errorCount,
  warningCount,
  diagnosticsOpen,
  onToggleDiagnostics,
  diagnosticsId,
  lastBuiltAt,
  stale = false,
  zoomLabel,
  onZoomOut,
  onZoomIn,
  onFitWidth,
  canZoomOut = true,
  canZoomIn = true,
  isFitWidth,
  onSyncToSource,
  canSyncToSource,
  className,
}: PdfToolbarProps) {
  const [isMac, setIsMac] = useState(false);

  useEffect(() => {
    setIsMac(/mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent));
  }, []);

  const shortcutHint = isMac ? '⌘S' : 'Ctrl+S';
  const resolvedFitWidth = isFitWidth ?? zoomLabel.toLowerCase() === 'fit';
  const hasLogs = Boolean(latestBuildId && logUrl);
  const hasPdf = Boolean(pdfUrl);
  const syncEnabled = canSyncToSource ?? Boolean(pdfUrl);

  const hasErrors = errorCount > 0;
  const hasWarnings = warningCount > 0;

  const diagSummary = hasErrors
    ? `${errorCount} ${errorCount === 1 ? 'error' : 'errors'}${
        hasWarnings ? `, ${warningCount} ${warningCount === 1 ? 'warning' : 'warnings'}` : ''
      }`
    : hasWarnings
      ? `${warningCount} ${warningCount === 1 ? 'warning' : 'warnings'}`
      : '0 errors, 0 warnings';

  const diagTitle = `${diagSummary}${stale && !hasErrors ? ' (PDF is behind latest edits)' : ''} — toggle diagnostics`;

  const showLinks = hasLogs || hasPdf;

  return (
    <TooltipProvider>
      <div
        className={cn(
          'pdf-toolbar flex min-h-10 w-full items-center border-b border-border bg-card px-2 py-1 text-xs',
          className,
        )}
        role="region"
        aria-label="PDF toolbar"
      >
        {/* One toolbar, in four groups with a line between them: build, output, source, view. */}
        <div
          role="toolbar"
          aria-label="Build and view"
          className="flex w-full flex-wrap items-center justify-between gap-1.5"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {/* Build: split [Recompile ▾] primary control and the clickable diagnostics badge */}
            <div
              className="pdf-toolbar-compile inline-flex shrink-0 items-stretch rounded-md shadow-xs"
              role="group"
              aria-label="Compile"
            >
              {/* While it builds it stays in the tab order (aria-disabled, not disabled) and keeps
                  its name, so a keyboard user who pressed it is not dropped to the page; the pane's
                  status says "Compiling…". */}
              <Tip label={compiling ? 'Compiling PDF…' : 'Recompile'} keys={shortcutHint}>
                <button
                  type="button"
                  disabled={!canBuild}
                  aria-disabled={compiling || undefined}
                  aria-busy={compiling || undefined}
                  aria-keyshortcuts={isMac ? 'Meta+S' : 'Control+S'}
                  onClick={() => {
                    if (canBuild && !compiling) onCompile();
                  }}
                  // A disabled button gets no tooltip: say why in the plain way.
                  title={canBuild ? undefined : 'Only editors can compile'}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-l-md border border-primary bg-primary px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-primary-foreground transition-colors duration-(--pw-fast) hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-70 aria-disabled:hover:bg-primary [@media(pointer:coarse)]:min-h-10"
                >
                  {compiling ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="size-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>Recompile</span>
                </button>
              </Tip>

              <DropdownMenu>
                <Tip label="Compile options">
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label="Compile options"
                      className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-r-md border border-l border-primary border-l-primary-foreground/25 bg-primary px-1.5 py-0.5 text-primary-foreground transition-colors duration-(--pw-fast) hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring aria-expanded:bg-primary/90 [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:min-w-10"
                    >
                      <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                </Tip>
                <DropdownMenuContent align="start" className="min-w-52">
                  <DropdownMenuCheckboxItem
                    checked={autoBuild}
                    disabled={!canBuild}
                    onCheckedChange={(checked) => onToggleAutoBuild(checked === true)}
                  >
                    Compile automatically
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuItem
                    disabled={!canBuild || compiling}
                    onSelect={() => {
                      if (canBuild && !compiling) onCompile();
                    }}
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    <span>Recompile</span>
                    <DropdownMenuShortcut>{shortcutHint}</DropdownMenuShortcut>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="font-normal text-muted-foreground">
                    Last built: {formatLastBuilt(lastBuiltAt)}
                  </DropdownMenuLabel>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {/* The badge opens the diagnostics drawer: a disclosure (`aria-expanded`), not a toggle. */}
            <button
              type="button"
              onClick={onToggleDiagnostics}
              aria-expanded={diagnosticsOpen}
              aria-controls={diagnosticsId}
              aria-label={`Build diagnostics: ${diagSummary}`}
              title={diagTitle}
              data-kind={hasErrors ? 'failed' : hasWarnings ? 'warning' : 'ok'}
              className={cn(
                'pdf-toolbar-diag inline-flex min-h-8 items-center gap-1 rounded-full border px-2 py-0.5 text-left text-xs font-medium whitespace-normal transition-colors duration-(--pw-fast) focus-visible:outline-2 focus-visible:outline-ring [@media(pointer:coarse)]:min-h-10',
                hasErrors
                  ? 'border-finding-line/40 bg-finding-wash text-finding hover:bg-finding-wash/80'
                  : hasWarnings
                    ? 'border-comment-line/40 bg-comment-wash text-comment hover:bg-comment-wash/80'
                    : 'border-ok-line/40 bg-ok-wash text-ok hover:bg-ok-wash/80',
              )}
            >
              {hasErrors ? (
                <>
                  <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{diagSummary}</span>
                </>
              ) : hasWarnings ? (
                <>
                  <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{diagSummary}</span>
                </>
              ) : (
                <Check className="size-3.5 shrink-0" aria-hidden="true" />
              )}
            </button>

            {/* Output: build log and the PDF (plain <a> links, zero next-router-prefetch) */}
            {showLinks && (
              <>
                <Sep />
                <div
                  className="pdf-toolbar-links flex flex-wrap items-center gap-0.5"
                  role="group"
                  aria-label="Build output"
                >
                  {hasLogs && logUrl && (
                    <Tip label="View build log">
                      <a
                        href={logUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cn(ICON_LINK_CLASS, 'gap-1 px-2')}
                      >
                        <FileText className="size-3.5 shrink-0" aria-hidden="true" />
                        <span>Logs</span>
                      </a>
                    </Tip>
                  )}
                  {hasPdf && pdfUrl && (
                    <>
                      <Tip label="Download PDF">
                        <a
                          href={pdfUrl}
                          download={pdfDownloadName}
                          aria-label="Download PDF"
                          className={ICON_LINK_CLASS}
                        >
                          <Download className="size-3.5 shrink-0" aria-hidden="true" />
                        </a>
                      </Tip>
                      <Tip label="Open PDF in new tab">
                        <a
                          href={pdfUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="Open PDF in new tab"
                          className={ICON_LINK_CLASS}
                        >
                          <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
                        </a>
                      </Tip>
                    </>
                  )}
                </div>
              </>
            )}

            {/* Source: the optional SyncTeX jump */}
            {onSyncToSource && (
              <>
                <Sep />
                <div
                  className="pdf-toolbar-sync flex items-center gap-0.5"
                  role="group"
                  aria-label="Source"
                >
                  <Tip label="Jump to source (SyncTeX)">
                    <button
                      type="button"
                      aria-label="Jump to source"
                      aria-disabled={!syncEnabled || undefined}
                      onClick={() => {
                        if (syncEnabled) onSyncToSource();
                      }}
                      className={COMPACT_ACTION_CLASS}
                    >
                      <ArrowLeft className="size-3.5 shrink-0" aria-hidden="true" />
                    </button>
                  </Tip>
                </div>
              </>
            )}
          </div>

          {/* View: compact zoom cluster (- 100% + Fit) */}
          <div
            className="pdf-toolbar-zoom flex flex-wrap items-center gap-0.5"
            role="group"
            aria-label="Size of the pages"
          >
            <Tip label="Zoom out">
              <button
                type="button"
                aria-label="Zoom out"
                aria-disabled={!canZoomOut || undefined}
                onClick={() => {
                  if (canZoomOut) onZoomOut();
                }}
                className={COMPACT_ACTION_CLASS}
              >
                <Minus className="size-3.5 shrink-0" aria-hidden="true" />
              </button>
            </Tip>
            <span
              aria-live="polite"
              className="min-w-9 px-1 text-center text-xs font-medium text-muted-foreground tabular-nums select-none"
            >
              {zoomLabel}
            </span>
            <Tip label="Zoom in">
              <button
                type="button"
                aria-label="Zoom in"
                aria-disabled={!canZoomIn || undefined}
                onClick={() => {
                  if (canZoomIn) onZoomIn();
                }}
                className={COMPACT_ACTION_CLASS}
              >
                <Plus className="size-3.5 shrink-0" aria-hidden="true" />
              </button>
            </Tip>
            <Tip label="Fit width">
              <button
                type="button"
                aria-label="Fit width"
                aria-disabled={resolvedFitWidth || undefined}
                onClick={() => {
                  if (!resolvedFitWidth) onFitWidth();
                }}
                className={cn(COMPACT_ACTION_CLASS, 'px-2')}
              >
                Fit
              </button>
            </Tip>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}

export default PdfToolbar;
