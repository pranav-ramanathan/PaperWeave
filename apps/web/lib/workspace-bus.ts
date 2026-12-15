// Decoupled event bus, active-editor bridge registry, and SSR-safe panel preferences for the
// persistent paper workspace (`files/layout.tsx`, `FileEditor.tsx`, `BuildPane.tsx`, `Outline`,
// `SelectionMenu`, `Review`, and `Assistant`). No React dependency so modules outside React trees
// (like CodeMirror extensions and Tiptap handlers) can emit and subscribe directly.

export type WorkspaceDiagnostic = {
  severity: 'error' | 'warning' | 'info';
  message: string;
  file?: string;
  line?: number;
  source?: string;
};

export type DrawerMode = 'review' | 'assistant';

export type ReviewTab = 'all' | 'comments' | 'changes' | 'language';

export type EditorSelectionContext = {
  fileId: string;
  path: string;
  from: string;
  to: string;
  words: string;
};

export type DrawerRequest = {
  mode: DrawerMode;
  tab?: ReviewTab;
  focusId?: string;
  action?: 'comment' | 'propose' | 'review' | 'fix';
  prompt?: string;
  diagnostic?: WorkspaceDiagnostic;
  selection?: EditorSelectionContext;
};

export type WorkspaceOutlineItem = {
  level: number;
  title: string;
  line: number;
  from: number;
  fileId?: string;
};

export type ActiveEditorBridge = {
  fileId: string;
  path: string;
  selection: (require?: boolean) => EditorSelectionContext | null;
  show: (from: string, to: string) => void;
  standing?: (from: string, to: string) => Promise<boolean> | boolean;
  changeText?: (
    from: string,
    to: string,
    expected: string,
    replacement: string,
  ) => Promise<boolean> | boolean;
  jumpToLine: (line: number) => void;
  insertAtCursor: (latex: string) => void;
  refreshMarks?: () => void;
};

export type PanelState = {
  sidebarOpen: boolean;
  drawerMode: DrawerMode | null;
};

export const DEFAULT_PANEL_STATE: PanelState = {
  sidebarOpen: true,
  drawerMode: null,
};

const PANEL_STATE_STORAGE_KEY = 'pw.workspace.panelState';

/**
 * Which view of the file is showing: the visual view (`visual`), Pages in its place when `PAGES` is
 * on (`pages`), or the source with the PDF beside it (`source`). The workspace shows the PDF pane
 * and its divider in every view but Pages.
 */
export type WorkspaceView = 'visual' | 'pages' | 'source';

const compileListeners = new Set<() => void>();
const diagnosticsListeners = new Set<(diags: WorkspaceDiagnostic[]) => void>();
const openDrawerListeners = new Set<(req: DrawerRequest) => void>();
const outlineListeners = new Set<(headings: WorkspaceOutlineItem[]) => void>();
const wordCountListeners = new Set<(count: number | null) => void>();
const activeEditorListeners = new Set<(api: ActiveEditorBridge | null) => void>();
const viewListeners = new Set<(view: WorkspaceView) => void>();

let currentDiagnostics: WorkspaceDiagnostic[] = [];
let lastDrawerRequest: DrawerRequest | null = null;
let currentOutline: WorkspaceOutlineItem[] = [];
let currentWordCount: number | null = null;
let currentActiveEditor: ActiveEditorBridge | null = null;
let currentView: WorkspaceView = 'visual';

function subscribe<T>(set: Set<T>, fn: T): () => void {
  set.add(fn);
  return () => {
    set.delete(fn);
  };
}

function emitVoid(set: Set<() => void>): void {
  for (const fn of [...set]) {
    if (!set.has(fn)) continue;
    try {
      fn();
    } catch {
      // Keep delivering to remaining listeners when one throws.
    }
  }
}

function emit<T>(set: Set<(payload: T) => void>, payload: T): void {
  for (const fn of [...set]) {
    if (!set.has(fn)) continue;
    try {
      fn(payload);
    } catch {
      // Keep delivering to remaining listeners when one throws.
    }
  }
}

/** Request a compile from anywhere in the workspace (e.g. `Mod-s` / `Mod-Enter`). */
export function requestCompile(): void {
  emitVoid(compileListeners);
}

/** Subscribe to compile requests. Returns an unsubscribe callback. */
export function onCompileRequested(fn: () => void): () => void {
  return subscribe(compileListeners, fn);
}

/** Publish the latest build diagnostics to listeners (editor lint markers, Assistant context). */
export function publishDiagnostics(diags: WorkspaceDiagnostic[]): void {
  currentDiagnostics = diags.map((d) => ({ ...d }));
  emit(diagnosticsListeners, getDiagnostics());
}

/** Subscribe to build diagnostics updates. Returns an unsubscribe callback. */
export function onDiagnostics(fn: (diags: WorkspaceDiagnostic[]) => void): () => void {
  return subscribe(diagnosticsListeners, fn);
}

/** Snapshot of the most recently published diagnostics. */
export function getDiagnostics(): WorkspaceDiagnostic[] {
  return currentDiagnostics.map((d) => ({ ...d }));
}

/** Request opening/focusing the right drawer (`review` or `assistant`). */
export function openDrawer(req: DrawerRequest): void {
  lastDrawerRequest = { ...req };
  emit(openDrawerListeners, { ...req });
}

/** Subscribe to drawer open/focus requests. Returns an unsubscribe callback. */
export function onOpenDrawer(fn: (req: DrawerRequest) => void): () => void {
  return subscribe(openDrawerListeners, fn);
}

/** Snapshot of the last drawer open request, if any. */
export function getLastDrawerRequest(): DrawerRequest | null {
  return lastDrawerRequest ? { ...lastDrawerRequest } : null;
}

/** Publish the active document's extracted LaTeX outline headings. */
export function publishOutline(headings: WorkspaceOutlineItem[]): void {
  // The same outline again (typing that changes no heading) tells no one.
  if (
    headings.length === currentOutline.length &&
    headings.every(
      (h, i) =>
        h.level === currentOutline[i].level &&
        h.title === currentOutline[i].title &&
        h.line === currentOutline[i].line &&
        h.from === currentOutline[i].from &&
        h.fileId === currentOutline[i].fileId,
    )
  )
    return;
  currentOutline = headings.map((h) => ({ ...h }));
  emit(outlineListeners, getOutline());
}

/** Subscribe to document outline updates. Returns an unsubscribe callback. */
export function onOutline(fn: (headings: WorkspaceOutlineItem[]) => void): () => void {
  return subscribe(outlineListeners, fn);
}

/** Snapshot of the most recently published document outline. */
export function getOutline(): WorkspaceOutlineItem[] {
  return currentOutline.map((h) => ({ ...h }));
}

/** Publish the active document's word count (or `null` when unavailable). */
export function publishWordCount(count: number | null): void {
  if (count === currentWordCount) return;
  currentWordCount = count;
  emit(wordCountListeners, currentWordCount);
}

/** Subscribe to word-count updates. Returns an unsubscribe callback. */
export function onWordCount(fn: (count: number | null) => void): () => void {
  return subscribe(wordCountListeners, fn);
}

/** Snapshot of the most recently published word count. */
export function getWordCount(): number | null {
  return currentWordCount;
}

/**
 * Register the currently mounted `FileEditor` bridge so persistent layout panels can query
 * selections, jump to lines, insert LaTeX, or apply edits across file transitions.
 * Cleanup only clears the registry if this registration is still the active one.
 */
export function registerActiveEditor(api: ActiveEditorBridge | null): () => void {
  currentActiveEditor = api;
  emit(activeEditorListeners, currentActiveEditor);
  if (api === null) return () => {};
  return () => {
    if (currentActiveEditor === api) {
      currentActiveEditor = null;
      emit(activeEditorListeners, null);
    }
  };
}

/** Read the currently registered active-editor bridge, if any. */
export function activeEditor(): ActiveEditorBridge | null {
  return currentActiveEditor;
}

/** Subscribe to active-editor registration changes. Returns an unsubscribe callback. */
export function onActiveEditor(fn: (api: ActiveEditorBridge | null) => void): () => void {
  return subscribe(activeEditorListeners, fn);
}

/** Say which view of the file is showing (the editor does, whenever it changes). */
export function publishView(view: WorkspaceView): void {
  if (view === currentView) return;
  currentView = view;
  emit(viewListeners, view);
}

/** Subscribe to the view showing. Returns an unsubscribe callback. */
export function onView(fn: (view: WorkspaceView) => void): () => void {
  return subscribe(viewListeners, fn);
}

/** The view showing now. */
export function getView(): WorkspaceView {
  return currentView;
}

function getStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    const ls = window.localStorage;
    if (!ls || typeof ls.getItem !== 'function' || typeof ls.setItem !== 'function') {
      return null;
    }
    return ls;
  } catch {
    return null;
  }
}

function normalizePanelState(raw: unknown): PanelState {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_PANEL_STATE };
  }
  const record = raw as Record<string, unknown>;
  const sidebarOpen =
    typeof record.sidebarOpen === 'boolean' ? record.sidebarOpen : DEFAULT_PANEL_STATE.sidebarOpen;
  const drawerMode: DrawerMode | null =
    record.drawerMode === 'review' ||
    record.drawerMode === 'assistant' ||
    record.drawerMode === null
      ? record.drawerMode
      : DEFAULT_PANEL_STATE.drawerMode;
  return { sidebarOpen, drawerMode };
}

/** Read persisted workspace panel state; returns `DEFAULT_PANEL_STATE` on SSR or invalid storage. */
export function readPanelState(): PanelState {
  const ls = getStorage();
  if (!ls) return { ...DEFAULT_PANEL_STATE };
  try {
    const raw = ls.getItem(PANEL_STATE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PANEL_STATE };
    return normalizePanelState(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PANEL_STATE };
  }
}

/** Merge and persist panel state updates; no-op on storage during SSR, returning resulting state. */
export function writePanelState(patch: Partial<PanelState>): PanelState {
  const current = readPanelState();
  const next = normalizePanelState({
    sidebarOpen: patch.sidebarOpen !== undefined ? patch.sidebarOpen : current.sidebarOpen,
    drawerMode: patch.drawerMode !== undefined ? patch.drawerMode : current.drawerMode,
  });
  const ls = getStorage();
  if (!ls) return next;
  try {
    ls.setItem(PANEL_STATE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota or security errors; callers still receive the resolved state.
  }
  return next;
}

/** Reset all listeners and cached snapshots for deterministic unit test isolation. */
export function resetWorkspaceBusForTest(): void {
  compileListeners.clear();
  diagnosticsListeners.clear();
  openDrawerListeners.clear();
  outlineListeners.clear();
  wordCountListeners.clear();
  activeEditorListeners.clear();
  viewListeners.clear();
  currentDiagnostics = [];
  lastDrawerRequest = null;
  currentOutline = [];
  currentWordCount = null;
  currentActiveEditor = null;
  currentView = 'visual';
}
