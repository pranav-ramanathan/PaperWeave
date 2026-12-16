'use client';

import { ArrowLeft, ArrowRight, PanelLeft } from 'lucide-react';
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { showInEditor, showInPdf } from '../lib/pdfsync';
import { cn } from '../lib/utils';
import {
  activeEditor,
  DEFAULT_PANEL_STATE,
  type DrawerMode,
  onOpenDrawer,
  type PanelState,
  readPanelState,
  writePanelState,
} from '../lib/workspace-bus';
import { Icon, MessageSquare, Sparkles, X } from './icon';
import { buttonVariants } from './ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip';

const DEFAULT_SIDEBAR_ID = 'workspace-sidebar';
const DEFAULT_DRAWER_ID = 'workspace-drawer';

type PanelSubscriber = (state: PanelState) => void;

const panelSubscribers = new Set<PanelSubscriber>();
let panelStateCache: PanelState = { ...DEFAULT_PANEL_STATE };
let stopBusDrawerSubscription: (() => void) | null = null;

function notifyPanelSubscribers(next: PanelState) {
  panelStateCache = next;
  for (const fn of [...panelSubscribers]) {
    fn(next);
  }
}

function setPersistedSidebarOpen(open: boolean) {
  const next = writePanelState({ sidebarOpen: open });
  notifyPanelSubscribers(next);
}

function setPersistedDrawerMode(mode: DrawerMode | null) {
  const next = writePanelState({ drawerMode: mode });
  notifyPanelSubscribers(next);
}

function ensureDrawerBusSubscription() {
  if (stopBusDrawerSubscription) return;
  stopBusDrawerSubscription = onOpenDrawer((req) => {
    setPersistedDrawerMode(req.mode);
  });
}

function releaseDrawerBusSubscription() {
  if (panelSubscribers.size === 0 && stopBusDrawerSubscription) {
    stopBusDrawerSubscription();
    stopBusDrawerSubscription = null;
  }
}

/**
 * Shared SSR-safe panel state hook backed by `workspace-bus.ts` (`readPanelState`,
 * `writePanelState`, `onOpenDrawer`, `DEFAULT_PANEL_STATE`). Hydrates in `useEffect` so
 * server HTML and initial client render match without hydration warnings.
 */
export function useWorkspacePanels() {
  const [state, setState] = useState<PanelState>(DEFAULT_PANEL_STATE);

  useEffect(() => {
    const initial = readPanelState();
    panelStateCache = initial;
    setState(initial);

    const subscriber: PanelSubscriber = (next) => setState(next);
    panelSubscribers.add(subscriber);
    ensureDrawerBusSubscription();

    return () => {
      panelSubscribers.delete(subscriber);
      releaseDrawerBusSubscription();
    };
  }, []);

  const setSidebarOpen = useCallback((open: boolean) => {
    setPersistedSidebarOpen(open);
  }, []);

  const toggleSidebar = useCallback(() => {
    setPersistedSidebarOpen(!panelStateCache.sidebarOpen);
  }, []);

  const setDrawerMode = useCallback((mode: DrawerMode | null) => {
    setPersistedDrawerMode(mode);
  }, []);

  const toggleDrawer = useCallback((mode: DrawerMode) => {
    const current = panelStateCache.drawerMode;
    setPersistedDrawerMode(current === mode ? null : mode);
  }, []);

  return {
    sidebarOpen: state.sidebarOpen,
    drawerMode: state.drawerMode,
    setSidebarOpen,
    toggleSidebar,
    setDrawerMode,
    toggleDrawer,
  };
}

function useModKeyLabel() {
  const [modKey, setModKey] = useState('Ctrl+');
  useEffect(() => {
    if (typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform)) {
      setModKey('⌘');
    }
  }, []);
  return modKey;
}

export type WorkspaceControlsProps = {
  reviewCount?: number;
  sidebarId?: string;
  drawerId?: string;
  toolbarExtra?: ReactNode;
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  drawerMode?: DrawerMode | null;
  onSelectDrawer?: (mode: DrawerMode) => void;
  className?: string;
};

/**
 * Composable workspace header toggles (`Files` sidebar toggle, `Review (N)` pill,
 * `Assistant` pill, and optional `toolbarExtra`). Safe to mount inside `AppBar` (e.g. in
 * `files/layout.tsx`) or inside `<WorkspaceShell showControls />`.
 */
export function WorkspaceControls({
  reviewCount,
  sidebarId = DEFAULT_SIDEBAR_ID,
  drawerId = DEFAULT_DRAWER_ID,
  toolbarExtra,
  sidebarOpen: controlledSidebarOpen,
  onToggleSidebar,
  drawerMode: controlledDrawerMode,
  onSelectDrawer,
  className,
}: WorkspaceControlsProps) {
  const panels = useWorkspacePanels();
  const modKey = useModKeyLabel();
  // The count the server gave stands until the open editor reports its own (it does as it loads
  // and whenever a thread or proposal opens or closes): the bar is not drawn again on that.
  const [liveCount, setLiveCount] = useState<number | null>(null);
  useEffect(() => {
    const take = (event: Event) => {
      const n = (event as CustomEvent<unknown>).detail;
      if (typeof n === 'number' && Number.isFinite(n) && n >= 0) setLiveCount(n);
    };
    window.addEventListener('paperweave:review-count', take);
    return () => window.removeEventListener('paperweave:review-count', take);
  }, []);
  const shownCount = typeof reviewCount === 'number' ? (liveCount ?? reviewCount) : undefined;

  const sidebarOpen =
    controlledSidebarOpen !== undefined ? controlledSidebarOpen : panels.sidebarOpen;
  const drawerMode = controlledDrawerMode !== undefined ? controlledDrawerMode : panels.drawerMode;

  const handleToggleSidebar = () => {
    if (onToggleSidebar) {
      onToggleSidebar();
    } else {
      panels.toggleSidebar();
    }
  };

  const handleToggleDrawer = (mode: DrawerMode) => {
    if (onSelectDrawer) {
      onSelectDrawer(mode);
    } else {
      panels.toggleDrawer(mode);
    }
  };

  return (
    <TooltipProvider>
      <div className={cn('workspace-controls', className)}>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className={cn(
                buttonVariants({ variant: 'outline', size: 'sm' }),
                'workspace-toggle-btn',
              )}
              aria-label="Files"
              aria-expanded={sidebarOpen}
              aria-controls={sidebarId}
              aria-keyshortcuts="Control+\ Meta+\"
              data-active={sidebarOpen ? 'true' : 'false'}
              onClick={handleToggleSidebar}
            >
              <PanelLeft className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="workspace-toggle-label">Files</span>
            </button>
          </TooltipTrigger>
          <TooltipContent>
            {sidebarOpen ? 'Hide file sidebar' : 'Show file sidebar'}
            <kbd>{`${modKey}\\`}</kbd>
          </TooltipContent>
        </Tooltip>

        <button
          type="button"
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'workspace-pill')}
          aria-pressed={drawerMode === 'review'}
          aria-controls={drawerId}
          data-drawer-toggle="review"
          onClick={() => handleToggleDrawer('review')}
        >
          <Icon icon={MessageSquare} className="size-3.5 shrink-0" />
          <span>Review</span>
          {typeof shownCount === 'number' && (
            <span className="workspace-pill-count">{`(${shownCount})`}</span>
          )}
        </button>

        <button
          type="button"
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'workspace-pill')}
          aria-pressed={drawerMode === 'assistant'}
          aria-controls={drawerId}
          data-drawer-toggle="assistant"
          onClick={() => handleToggleDrawer('assistant')}
        >
          <Icon icon={Sparkles} className="size-3.5 shrink-0" />
          <span>Assistant</span>
        </button>

        {toolbarExtra}
      </div>
    </TooltipProvider>
  );
}

export type WorkspaceDividerControlsProps = {
  onSyncForward?: () => void;
  onSyncBackward?: () => void;
  forwardLabel?: string;
  backwardLabel?: string;
  forwardDisabled?: boolean;
  backwardDisabled?: boolean;
  variant?: 'divider' | 'inline';
  className?: string;
  style?: CSSProperties;
};

/**
 * Overleaf-style SyncTeX `→` / `←` controls positioned cleanly alongside the Editor/PDF
 * resize divider (without nesting inside `role="separator"` or blocking the handle's drag
 * midpoint). Falls back to `lib/pdfsync.ts` + `activeEditor()` when callbacks are omitted.
 */
export function WorkspaceDividerControls({
  onSyncForward,
  onSyncBackward,
  forwardLabel = 'Jump to PDF',
  backwardLabel = 'Jump to source',
  forwardDisabled = false,
  backwardDisabled = false,
  variant = 'divider',
  className,
  style,
}: WorkspaceDividerControlsProps) {
  const handleForward = () => {
    if (onSyncForward) {
      onSyncForward();
      return;
    }
    const ed = activeEditor();
    if (ed) {
      showInPdf({ fileId: ed.fileId, path: ed.path, line: 1 });
    }
  };

  const handleBackward = () => {
    if (onSyncBackward) {
      onSyncBackward();
      return;
    }
    const ed = activeEditor();
    if (ed) {
      showInEditor({ fileId: ed.fileId, path: ed.path, line: 1 });
    }
  };

  return (
    <div
      role="group"
      aria-label="Source and PDF navigation"
      data-variant={variant}
      className={cn('workspace-divider-controls', className)}
      style={style}
    >
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="workspace-sync-btn"
              aria-label={forwardLabel}
              disabled={forwardDisabled}
              onClick={handleForward}
            >
              <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent side={variant === 'divider' ? 'right' : 'bottom'}>
            {forwardLabel}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="workspace-sync-btn"
              aria-label={backwardLabel}
              disabled={backwardDisabled}
              onClick={handleBackward}
            >
              <ArrowLeft className="size-3.5 shrink-0" aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent side={variant === 'divider' ? 'left' : 'bottom'}>
            {backwardLabel}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </div>
  );
}

export type WorkspaceShellProps = {
  sidebar?: ReactNode;
  children: ReactNode;
  drawer?: ReactNode;
  drawerContent?: ReactNode;
  reviewDrawer?: ReactNode;
  assistantDrawer?: ReactNode;
  renderDrawer?: (mode: DrawerMode) => ReactNode;
  reviewCount?: number;
  onSyncForward?: () => void;
  onSyncBackward?: () => void;
  showDividerControls?: boolean;
  toolbarExtra?: ReactNode;
  showControls?: boolean;
  drawerLabel?: string;
  sidebarId?: string;
  drawerId?: string;
  sidebarOpen?: boolean;
  onSidebarOpenChange?: (open: boolean) => void;
  drawerMode?: DrawerMode | null;
  onDrawerModeChange?: (mode: DrawerMode | null) => void;
  className?: string;
};

/**
 * 3-zone adaptive workspace shell:
 * 1. Collapsible Left Sidebar (`14rem` <-> `0`, `Mod+\` shortcut, hidden from Tab order when closed)
 * 2. Resizable Center (`children` hosting `Panes` + optional `WorkspaceDividerControls` SyncTeX arrows)
 * 3. Collapsible Right Drawer (`22rem`, closed by default, opens on `openDrawer(...)` or header pills)
 */
export function WorkspaceShell({
  sidebar,
  children,
  drawer,
  drawerContent,
  reviewDrawer,
  assistantDrawer,
  renderDrawer,
  reviewCount,
  onSyncForward,
  onSyncBackward,
  showDividerControls = false,
  toolbarExtra,
  showControls = false,
  drawerLabel,
  sidebarId = DEFAULT_SIDEBAR_ID,
  drawerId = DEFAULT_DRAWER_ID,
  sidebarOpen: controlledSidebarOpen,
  onSidebarOpenChange,
  drawerMode: controlledDrawerMode,
  onDrawerModeChange,
  className,
}: WorkspaceShellProps) {
  const panels = useWorkspacePanels();
  const centerRef = useRef<HTMLDivElement>(null);

  const sidebarOpen =
    controlledSidebarOpen !== undefined ? controlledSidebarOpen : panels.sidebarOpen;
  const drawerMode = controlledDrawerMode !== undefined ? controlledDrawerMode : panels.drawerMode;

  const setSidebarOpen = useCallback(
    (open: boolean) => {
      if (onSidebarOpenChange) {
        onSidebarOpenChange(open);
      } else {
        panels.setSidebarOpen(open);
      }
    },
    [onSidebarOpenChange, panels],
  );

  const setDrawerMode = useCallback(
    (mode: DrawerMode | null) => {
      if (onDrawerModeChange) {
        onDrawerModeChange(mode);
      } else {
        panels.setDrawerMode(mode);
      }
    },
    [onDrawerModeChange, panels],
  );

  const toggleSidebar = useCallback(() => {
    setSidebarOpen(!sidebarOpen);
  }, [setSidebarOpen, sidebarOpen]);

  const toggleDrawer = useCallback(
    (mode: DrawerMode) => {
      setDrawerMode(drawerMode === mode ? null : mode);
    },
    [drawerMode, setDrawerMode],
  );

  // Global `Mod+\` (`Cmd+\` on macOS, `Ctrl+\` elsewhere) toggles the left sidebar.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key !== '\\' && e.code !== 'Backslash') return;
      e.preventDefault();
      toggleSidebar();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [toggleSidebar]);

  const hasDividerControls = Boolean(showDividerControls || onSyncForward || onSyncBackward);

  // Keep divider SyncTeX controls horizontally aligned with `[data-separator]` as panes resize.
  useEffect(() => {
    if (!hasDividerControls) return;
    const center = centerRef.current;
    if (!center) return;

    const updateDividerPosition = () => {
      const separator = center.querySelector<HTMLElement>('[data-separator]');
      if (!separator) {
        center.style.removeProperty('--pw-divider-x');
        return;
      }
      const centerRect = center.getBoundingClientRect();
      const sepRect = separator.getBoundingClientRect();
      if (centerRect.width <= 0 || sepRect.height <= 0) return;
      const offsetX = sepRect.left - centerRect.left + sepRect.width / 2;
      center.style.setProperty('--pw-divider-x', `${Math.round(offsetX)}px`);
    };

    updateDividerPosition();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateDividerPosition) : null;
    resizeObserver?.observe(center);

    // Not for what changes inside an editor: every key there changes styles and nodes, and
    // measuring here then laid the whole page out in that key's task, again after each change
    // Pages makes between keys. The panes' sizes are on the panels, outside the editors.
    const inEditor = (node: Node) =>
      !!(node instanceof Element ? node : node.parentElement)?.closest(
        '.ProseMirror, .cm-editor, .pg-root',
      );
    const mutationObserver =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver((records) => {
            if (records.some((r) => !inEditor(r.target))) updateDividerPosition();
          })
        : null;
    mutationObserver?.observe(center, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'data-panel-size'],
    });

    window.addEventListener('resize', updateDividerPosition);
    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener('resize', updateDividerPosition);
    };
  }, [hasDividerControls, sidebarOpen, drawerMode]);

  const hasSidebar = sidebar !== undefined && sidebar !== null && sidebar !== false;
  const effectiveSidebarState = hasSidebar && sidebarOpen ? 'open' : 'closed';
  const effectiveDrawerState: 'closed' | DrawerMode = drawerMode ?? 'closed';
  const isDrawerOpen = drawerMode !== null;
  const hasBar = Boolean(showControls || toolbarExtra);

  const hasReviewDrawer =
    reviewDrawer !== undefined && reviewDrawer !== null && reviewDrawer !== false;
  const hasAssistantDrawer =
    assistantDrawer !== undefined && assistantDrawer !== null && assistantDrawer !== false;
  const fallbackDrawerContent = drawerContent ?? drawer ?? null;
  const hasFallbackDrawer =
    fallbackDrawerContent !== undefined &&
    fallbackDrawerContent !== null &&
    fallbackDrawerContent !== false;
  const showFallbackDrawer = hasFallbackDrawer && (!hasReviewDrawer || !hasAssistantDrawer);

  const resolvedDrawerLabel =
    drawerLabel ?? (drawerMode === 'assistant' ? 'AI Assistant' : 'Review');

  return (
    <div
      className={cn('workspace workspace-shell', className)}
      data-sidebar={effectiveSidebarState}
      data-drawer={effectiveDrawerState}
      data-has-bar={hasBar ? 'true' : undefined}
    >
      {hasBar && (
        <div className="workspace-bar">
          <WorkspaceControls
            reviewCount={reviewCount}
            sidebarId={sidebarId}
            drawerId={drawerId}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={toggleSidebar}
            drawerMode={drawerMode}
            onSelectDrawer={toggleDrawer}
            toolbarExtra={toolbarExtra}
          />
        </div>
      )}

      {hasSidebar && (
        <div id={sidebarId} className="workspace-sidebar" hidden={!sidebarOpen}>
          {sidebar}
        </div>
      )}

      <div ref={centerRef} className="workspace-center">
        {children}
        {hasDividerControls && (
          <WorkspaceDividerControls onSyncForward={onSyncForward} onSyncBackward={onSyncBackward} />
        )}
      </div>

      <aside
        id={drawerId}
        className="workspace-drawer"
        aria-label={resolvedDrawerLabel}
        hidden={!isDrawerOpen}
      >
        <div className="workspace-drawer-head">
          <span className="workspace-drawer-title">
            {drawerMode === 'assistant' ? 'Assistant' : 'Review'}
          </span>
          <button
            type="button"
            className={cn(
              buttonVariants({ variant: 'ghost', size: 'icon-xs' }),
              'workspace-drawer-close',
            )}
            aria-label="Close drawer"
            onClick={() => setDrawerMode(null)}
          >
            <Icon icon={X} className="size-3.5" />
          </button>
        </div>
        <div className="workspace-drawer-body">
          {renderDrawer ? (
            drawerMode !== null ? (
              renderDrawer(drawerMode)
            ) : null
          ) : (
            <>
              {hasReviewDrawer && (
                <div
                  className="workspace-drawer-panel h-full min-h-0 min-w-0"
                  data-drawer-panel="review"
                  hidden={drawerMode !== 'review'}
                >
                  {reviewDrawer}
                </div>
              )}
              {hasAssistantDrawer && (
                <div
                  className="workspace-drawer-panel h-full min-h-0 min-w-0"
                  data-drawer-panel="assistant"
                  hidden={drawerMode !== 'assistant'}
                >
                  {assistantDrawer}
                </div>
              )}
              {showFallbackDrawer &&
                (hasReviewDrawer || hasAssistantDrawer ? (
                  <div
                    className="workspace-drawer-panel h-full min-h-0 min-w-0"
                    data-drawer-panel="fallback"
                    hidden={
                      !isDrawerOpen ||
                      (drawerMode === 'review' && hasReviewDrawer) ||
                      (drawerMode === 'assistant' && hasAssistantDrawer)
                    }
                  >
                    {fallbackDrawerContent}
                  </div>
                ) : (
                  fallbackDrawerContent
                ))}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

export default WorkspaceShell;
