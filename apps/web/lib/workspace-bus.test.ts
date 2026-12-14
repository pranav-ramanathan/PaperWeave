import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  activeEditor,
  DEFAULT_PANEL_STATE,
  getDiagnostics,
  getLastDrawerRequest,
  getOutline,
  getView,
  getWordCount,
  onActiveEditor,
  onCompileRequested,
  onDiagnostics,
  onOpenDrawer,
  onOutline,
  onView,
  onWordCount,
  openDrawer,
  publishDiagnostics,
  publishOutline,
  publishView,
  publishWordCount,
  readPanelState,
  registerActiveEditor,
  requestCompile,
  resetWorkspaceBusForTest,
  writePanelState,
  type ActiveEditorBridge,
  type DrawerRequest,
  type WorkspaceDiagnostic,
  type WorkspaceOutlineItem,
} from './workspace-bus';

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

beforeEach(() => {
  resetWorkspaceBusForTest();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetWorkspaceBusForTest();
});

describe('compile request channel', () => {
  test('delivers compile requests and stops after unsubscribe', () => {
    const calls: string[] = [];
    const offA = onCompileRequested(() => calls.push('a'));
    const offB = onCompileRequested(() => calls.push('b'));

    requestCompile();
    expect(calls).toEqual(['a', 'b']);

    offA();
    offA(); // idempotent
    requestCompile();
    expect(calls).toEqual(['a', 'b', 'b']);

    offB();
    requestCompile();
    expect(calls).toEqual(['a', 'b', 'b']);
  });

  test('isolates throwing listeners and handles unsubscribe during emit', () => {
    const calls: string[] = [];
    let offLater: () => void = () => {};
    let offSelf: () => void = () => {};

    offSelf = onCompileRequested(() => {
      calls.push('self');
      offSelf();
      offLater();
    });
    onCompileRequested(() => {
      calls.push('throws');
      throw new Error('boom');
    });
    offLater = onCompileRequested(() => {
      calls.push('later');
    });
    onCompileRequested(() => {
      calls.push('survivor');
    });

    expect(() => requestCompile()).not.toThrow();
    expect(calls).toEqual(['self', 'throws', 'survivor']);

    calls.length = 0;
    requestCompile();
    expect(calls).toEqual(['throws', 'survivor']);
  });
});

describe('diagnostics channel', () => {
  test('publishes diagnostics, updates snapshot, and isolates caller mutations', () => {
    expect(getDiagnostics()).toEqual([]);

    const received: WorkspaceDiagnostic[][] = [];
    const off = onDiagnostics((diags) => received.push(diags));

    const batch: WorkspaceDiagnostic[] = [
      { severity: 'error', message: 'Undefined control sequence', file: 'main.tex', line: 12 },
      {
        severity: 'warning',
        message: 'Overfull \\hbox',
        file: 'main.tex',
        line: 24,
        source: 'pdflatex',
      },
    ];
    publishDiagnostics(batch);

    batch.push({ severity: 'info', message: 'Mutated later' });
    expect(getDiagnostics()).toHaveLength(2);
    expect(received).toHaveLength(1);
    expect(received[0]).toEqual([
      { severity: 'error', message: 'Undefined control sequence', file: 'main.tex', line: 12 },
      {
        severity: 'warning',
        message: 'Overfull \\hbox',
        file: 'main.tex',
        line: 24,
        source: 'pdflatex',
      },
    ]);

    const snapshot = getDiagnostics();
    snapshot.pop();
    expect(getDiagnostics()).toHaveLength(2);

    off();
    publishDiagnostics([]);
    expect(getDiagnostics()).toEqual([]);
    expect(received).toHaveLength(1);
  });
});

describe('drawer request channel', () => {
  test('emits review and assistant drawer requests and records last request', () => {
    expect(getLastDrawerRequest()).toBeNull();

    const seen: DrawerRequest[] = [];
    const off = onOpenDrawer((req) => seen.push(req));

    const reviewReq: DrawerRequest = {
      mode: 'review',
      tab: 'comments',
      focusId: 'thread-42',
      action: 'comment',
      selection: { fileId: 'f1', path: 'main.tex', from: '10', to: '24', words: 'hello world' },
    };
    openDrawer(reviewReq);

    expect(seen).toEqual([reviewReq]);
    expect(getLastDrawerRequest()).toEqual(reviewReq);

    const assistantReq: DrawerRequest = {
      mode: 'assistant',
      action: 'fix',
      prompt: 'Fix this build error',
      diagnostic: { severity: 'error', message: 'Missing $ inserted', file: 'sec.tex', line: 8 },
    };
    openDrawer(assistantReq);

    expect(seen).toEqual([reviewReq, assistantReq]);
    expect(getLastDrawerRequest()).toEqual(assistantReq);

    off();
    openDrawer({ mode: 'review', tab: 'all' });
    expect(seen).toHaveLength(2);
    expect(getLastDrawerRequest()).toEqual({ mode: 'review', tab: 'all' });
  });
});

describe('outline and word count channels', () => {
  test('publishes outline headings and exposes snapshot', () => {
    expect(getOutline()).toEqual([]);
    const updates: WorkspaceOutlineItem[][] = [];
    const off = onOutline((items) => updates.push(items));

    const headings: WorkspaceOutlineItem[] = [
      { level: 1, title: 'Introduction', line: 5, from: 42, fileId: 'f1' },
      { level: 2, title: 'Background', line: 18, from: 210, fileId: 'f1' },
    ];
    publishOutline(headings);

    expect(getOutline()).toEqual(headings);
    expect(updates).toEqual([headings]);

    off();
    publishOutline([]);
    expect(getOutline()).toEqual([]);
    expect(updates).toHaveLength(1);
  });

  test('an equal outline, or the same word count, is not published again', () => {
    const outlines: WorkspaceOutlineItem[][] = [];
    const counts: Array<number | null> = [];
    const offOutline = onOutline((items) => outlines.push(items));
    const offCount = onWordCount((count) => counts.push(count));
    const heading = { level: 1, title: 'Introduction', line: 5, from: 42, fileId: 'f1' };

    publishOutline([heading]);
    publishOutline([{ ...heading }]);
    publishWordCount(12);
    publishWordCount(12);
    expect(outlines).toEqual([[heading]]);
    expect(counts).toEqual([12]);

    // A heading moved by typing above it is a change.
    publishOutline([{ ...heading, from: 43 }]);
    publishWordCount(13);
    expect(outlines).toEqual([[heading], [{ ...heading, from: 43 }]]);
    expect(counts).toEqual([12, 13]);

    offOutline();
    offCount();
  });

  test('publishes numeric and null word counts', () => {
    expect(getWordCount()).toBeNull();
    const counts: Array<number | null> = [];
    const off = onWordCount((count) => counts.push(count));

    publishWordCount(0);
    expect(getWordCount()).toBe(0);

    publishWordCount(1450);
    expect(getWordCount()).toBe(1450);

    publishWordCount(null);
    expect(getWordCount()).toBeNull();
    expect(counts).toEqual([0, 1450, null]);

    off();
    publishWordCount(99);
    expect(getWordCount()).toBe(99);
    expect(counts).toEqual([0, 1450, null]);
  });
});

describe('active-editor bridge registry', () => {
  function makeBridge(fileId: string, path: string): ActiveEditorBridge {
    return {
      fileId,
      path,
      selection: (require) =>
        require ? { fileId, path, from: '1', to: '5', words: 'test' } : null,
      show: vi.fn(),
      standing: vi.fn().mockResolvedValue(true),
      changeText: vi.fn().mockResolvedValue(true),
      jumpToLine: vi.fn(),
      insertAtCursor: vi.fn(),
      refreshMarks: vi.fn(),
    };
  }

  test('registers, notifies listeners, and prevents stale cleanup from clearing a newer editor', () => {
    expect(activeEditor()).toBeNull();
    const history: Array<string | null> = [];
    const off = onActiveEditor((api) => history.push(api?.fileId ?? null));

    const editorA = makeBridge('f1', 'main.tex');
    const unregA = registerActiveEditor(editorA);
    expect(activeEditor()).toBe(editorA);

    const editorB = makeBridge('f2', 'sections/intro.tex');
    const unregB = registerActiveEditor(editorB);
    expect(activeEditor()).toBe(editorB);

    // Stale unmount of editorA must not clobber editorB.
    unregA();
    expect(activeEditor()).toBe(editorB);

    unregB();
    expect(activeEditor()).toBeNull();

    // Explicit null registration works cleanly.
    const unregNull = registerActiveEditor(null);
    unregNull();
    expect(activeEditor()).toBeNull();

    expect(history).toEqual(['f1', 'f2', null, null]);
    off();
  });
});

describe('SSR-safe panel state persistence', () => {
  test('returns defaults and no-ops storage when window is absent (SSR)', () => {
    vi.stubGlobal('window', undefined);

    const initial = readPanelState();
    expect(initial).toEqual(DEFAULT_PANEL_STATE);

    // Mutating returned object must not affect DEFAULT_PANEL_STATE.
    initial.sidebarOpen = false;
    expect(readPanelState()).toEqual({ sidebarOpen: true, drawerMode: null });

    const written = writePanelState({ drawerMode: 'assistant' });
    expect(written).toEqual({ sidebarOpen: true, drawerMode: 'assistant' });
    expect(readPanelState()).toEqual(DEFAULT_PANEL_STATE);
  });

  test('merges and persists partial updates in mocked localStorage', () => {
    const ls = makeMemoryStorage();
    vi.stubGlobal('window', { localStorage: ls });

    expect(readPanelState()).toEqual({ sidebarOpen: true, drawerMode: null });

    expect(writePanelState({ sidebarOpen: false })).toEqual({
      sidebarOpen: false,
      drawerMode: null,
    });
    expect(readPanelState()).toEqual({ sidebarOpen: false, drawerMode: null });

    expect(writePanelState({ drawerMode: 'review' })).toEqual({
      sidebarOpen: false,
      drawerMode: 'review',
    });
    expect(readPanelState()).toEqual({ sidebarOpen: false, drawerMode: 'review' });

    expect(writePanelState({ drawerMode: 'assistant', sidebarOpen: true })).toEqual({
      sidebarOpen: true,
      drawerMode: 'assistant',
    });
    expect(readPanelState()).toEqual({ sidebarOpen: true, drawerMode: 'assistant' });
  });

  test('recovers cleanly from corrupt JSON, invalid fields, or throwing localStorage', () => {
    const ls = makeMemoryStorage();
    vi.stubGlobal('window', { localStorage: ls });

    ls.setItem('pw.workspace.panelState', '{not-json');
    expect(readPanelState()).toEqual(DEFAULT_PANEL_STATE);

    ls.setItem(
      'pw.workspace.panelState',
      JSON.stringify({ sidebarOpen: 'invalid', drawerMode: 'unknown' }),
    );
    expect(readPanelState()).toEqual(DEFAULT_PANEL_STATE);

    const throwingStorage = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    vi.stubGlobal('window', { localStorage: throwingStorage });

    expect(readPanelState()).toEqual(DEFAULT_PANEL_STATE);
    expect(writePanelState({ sidebarOpen: false, drawerMode: 'review' })).toEqual({
      sidebarOpen: false,
      drawerMode: 'review',
    });
  });
});

describe('resetWorkspaceBusForTest', () => {
  test('clears all listeners and snapshots', () => {
    const compileFn = vi.fn();
    onCompileRequested(compileFn);
    publishDiagnostics([{ severity: 'info', message: 'ok' }]);
    openDrawer({ mode: 'assistant', prompt: 'hi' });
    publishOutline([{ level: 1, title: 'Sec', line: 1, from: 0 }]);
    publishWordCount(123);
    registerActiveEditor({
      fileId: 'f1',
      path: 'main.tex',
      selection: () => null,
      show: () => {},
      jumpToLine: () => {},
      insertAtCursor: () => {},
    });

    resetWorkspaceBusForTest();

    expect(getDiagnostics()).toEqual([]);
    expect(getLastDrawerRequest()).toBeNull();
    expect(getOutline()).toEqual([]);
    expect(getWordCount()).toBeNull();
    expect(activeEditor()).toBeNull();

    requestCompile();
    expect(compileFn).not.toHaveBeenCalled();
  });

  test('says which view is showing, once for each change', () => {
    const seen = vi.fn();
    const off = onView(seen);
    expect(getView()).toBe('visual');
    publishView('pages');
    publishView('pages');
    publishView('source');
    expect(seen.mock.calls).toEqual([['pages'], ['source']]);
    expect(getView()).toBe('source');
    off();
    publishView('visual');
    expect(seen).toHaveBeenCalledTimes(2);
    resetWorkspaceBusForTest();
    expect(getView()).toBe('visual');
  });
});
