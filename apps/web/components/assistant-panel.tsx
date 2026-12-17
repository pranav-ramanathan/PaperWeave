'use client';

import type { AssistantEdit, AssistantResponse } from '@paperweave/server';
import { diffWords } from '@paperweave/server/textdiff';
import katex from 'katex';
import {
  Check,
  Copy,
  CornerDownLeft,
  FileText,
  KeyRound,
  Quote,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { marks, setMarks } from '../lib/builds';
import { mathPlan } from '../lib/mathlimit';
import {
  type ActiveEditorBridge,
  activeEditor,
  type DrawerRequest,
  type EditorSelectionContext,
  getDiagnostics,
  getLastDrawerRequest,
  onActiveEditor,
  onDiagnostics,
  onOpenDrawer,
  type WorkspaceDiagnostic,
} from '../lib/workspace-bus';
import { Icon } from './icon';
import { Badge } from './ui/badge';
import { Button } from './ui/button';

export type AssistantPanelProps = {
  projectId: string;
  fileId: string;
  filePath: string;
  canReview: boolean;
  isOwner: boolean;
  canWrite?: boolean;
  onOpenSettings?: () => void;
  onProposalCreated?: () => void;
};

type AssistantProvider = 'your-anthropic' | 'your-openrouter' | 'paperweave';
type AssistantReplyPayload = AssistantResponse & { provider?: AssistantProvider };

const PROVIDER_CHIP_LABEL: Partial<Record<AssistantProvider, string>> = {
  'your-anthropic': 'Using your Anthropic key',
  'your-openrouter': 'Using your OpenRouter account',
};

type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  model?: string;
  edits?: AssistantEdit[];
  error?: string;
  contextSummary?: string;
};

type EditCardStatus = {
  proposing?: boolean;
  proposed?: boolean;
  error?: string;
  copied?: boolean;
  inserted?: boolean;
};

const QUICK_ACTIONS = [
  {
    id: 'proofread',
    label: 'Proofread',
    prompt:
      'Proofread the attached passage or active file for grammar, clarity, and LaTeX typos without altering claims or numbers.',
    mode: 'send' as const,
  },
  {
    id: 'tighten',
    label: 'Tighten prose',
    prompt:
      'Tighten the prose to be more concise and idiomatic while preserving all technical meaning, numbers, and citations.',
    mode: 'send' as const,
  },
  {
    id: 'claims',
    label: 'Check claims & citations',
    prompt:
      'Check claims, quantitative statements, and citations in the active passage for consistency and missing references.',
    mode: 'send' as const,
  },
  {
    id: 'fix',
    label: 'Fix build error',
    prompt: 'Fix the current LaTeX build error and briefly explain what caused it.',
    mode: 'send' as const,
    requiresError: true,
  },
  {
    id: 'draft',
    label: 'Draft equation / table',
    prompt: 'Draft a LaTeX equation or booktabs table for: ',
    mode: 'populate' as const,
  },
];

function previewWords(text: string, max = 56): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= max) return collapsed;
  return `${collapsed.slice(0, max - 1)}…`;
}

function diagnosticSummary(d: WorkspaceDiagnostic): string {
  const loc = d.file ? `${d.file}${d.line ? `:${d.line}` : ''}: ` : '';
  return `${loc}${d.message}`;
}

function firstErrorDiagnostic(diags: WorkspaceDiagnostic[]): WorkspaceDiagnostic | null {
  return diags.find((d) => d.severity === 'error') ?? null;
}

/**
 * Render a LaTeX math segment with KaTeX in CSP-safe mode (`trust: false`, no `<style>` tags).
 * Falls back to plain code text when oversized or invalid.
 */
function MathSegment({ tex, display }: { tex: string; display: boolean }) {
  const trimmed = tex.trim();
  const html = useMemo(() => {
    if (!trimmed) return null;
    const plan = mathPlan(trimmed);
    if (!plan) return null;
    try {
      return katex.renderToString(trimmed, {
        displayMode: display,
        throwOnError: true,
        trust: false,
        strict: false,
        ...plan,
      });
    } catch {
      return null;
    }
  }, [trimmed, display]);

  if (!html) {
    return <code className="assistant-math-fallback">{display ? `$$${tex}$$` : `$${tex}$`}</code>;
  }

  return display ? (
    <div
      className="assistant-math-block"
      // Safe: output comes strictly from KaTeX with `trust: false`, never raw model HTML.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  ) : (
    <span
      className="assistant-math-inline"
      // Safe: output comes strictly from KaTeX with `trust: false`, never raw model HTML.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function isSafeHref(url: string): boolean {
  return url.startsWith('https://') || url.startsWith('http://') || url.startsWith('#');
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  let buf = '';
  let tokenId = 0;

  const flush = () => {
    if (buf) {
      out.push(buf);
      buf = '';
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // Escaped dollar sign
    if (ch === '\\' && text[i + 1] === '$') {
      buf += '$';
      i += 2;
      continue;
    }

    // Inline code: `...`
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        out.push(<code key={`${keyPrefix}-c-${tokenId++}`}>{text.slice(i + 1, end)}</code>);
        i = end + 1;
        continue;
      }
    }

    // Display math inline: $$...$$
    if (ch === '$' && text[i + 1] === '$') {
      const end = text.indexOf('$$', i + 2);
      if (end > i + 2) {
        flush();
        out.push(
          <MathSegment key={`${keyPrefix}-dm-${tokenId++}`} tex={text.slice(i + 2, end)} display />,
        );
        i = end + 2;
        continue;
      }
    }

    // Inline math: $...$
    if (ch === '$' && text[i + 1] && !/\s/.test(text[i + 1])) {
      let end = i + 1;
      let found = -1;
      while (end < text.length) {
        if (text[end] === '\\') {
          end += 2;
          continue;
        }
        if (text[end] === '\n') break;
        if (text[end] === '$' && end > i + 1 && !/\s/.test(text[end - 1])) {
          found = end;
          break;
        }
        end++;
      }
      if (found > i + 1) {
        flush();
        out.push(
          <MathSegment
            key={`${keyPrefix}-im-${tokenId++}`}
            tex={text.slice(i + 1, found)}
            display={false}
          />,
        );
        i = found + 1;
        continue;
      }
    }

    // Inline LaTeX delimiters: \(...\) and \[...\]
    if (ch === '\\' && text[i + 1] === '(') {
      const end = text.indexOf('\\)', i + 2);
      if (end > i + 2) {
        flush();
        out.push(
          <MathSegment
            key={`${keyPrefix}-pm-${tokenId++}`}
            tex={text.slice(i + 2, end)}
            display={false}
          />,
        );
        i = end + 2;
        continue;
      }
    }
    if (ch === '\\' && text[i + 1] === '[') {
      const end = text.indexOf('\\]', i + 2);
      if (end > i + 2) {
        flush();
        out.push(
          <MathSegment key={`${keyPrefix}-bm-${tokenId++}`} tex={text.slice(i + 2, end)} display />,
        );
        i = end + 2;
        continue;
      }
    }

    // Bold: **...**
    if (ch === '*' && text[i + 1] === '*') {
      const end = text.indexOf('**', i + 2);
      if (end > i + 2 && !text.slice(i + 2, end).includes('\n')) {
        flush();
        const k = `${keyPrefix}-b-${tokenId++}`;
        out.push(<strong key={k}>{renderInline(text.slice(i + 2, end), k)}</strong>);
        i = end + 2;
        continue;
      }
    }

    // Italic: *...*
    if (ch === '*' && text[i + 1] !== '*') {
      const end = text.indexOf('*', i + 1);
      if (end > i + 1 && !text.slice(i + 1, end).includes('\n')) {
        flush();
        const k = `${keyPrefix}-em-${tokenId++}`;
        out.push(<em key={k}>{renderInline(text.slice(i + 1, end), k)}</em>);
        i = end + 1;
        continue;
      }
    }

    // Markdown link: [label](url)
    if (ch === '[') {
      const closeBracket = text.indexOf(']', i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = text.slice(i + 1, closeBracket);
          const href = text.slice(closeBracket + 2, closeParen).trim();
          if (isSafeHref(href)) {
            flush();
            out.push(
              <a
                key={`${keyPrefix}-a-${tokenId++}`}
                href={href}
                target={href.startsWith('#') ? undefined : '_blank'}
                rel={href.startsWith('#') ? undefined : 'noopener noreferrer'}
              >
                {label}
              </a>,
            );
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    buf += ch;
    i += 1;
  }

  flush();
  return out;
}

/**
 * Pure React Markdown + KaTeX renderer. Never passes raw model HTML into `dangerouslySetInnerHTML`.
 */
function AssistantMarkdown({ content }: { content: string }) {
  const blocks = useMemo(() => {
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const nodes: ReactNode[] = [];
    let i = 0;
    let blockId = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (!line.trim()) {
        i++;
        continue;
      }

      // Fenced code block
      const fenceMatch = /^```([^\s`]*)\s*$/.exec(line.trim());
      if (fenceMatch) {
        const lang = fenceMatch[1];
        const codeLines: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        nodes.push(
          <pre key={`b-${blockId++}`} className="assistant-code" data-lang={lang || undefined}>
            <code>{codeLines.join('\n')}</code>
          </pre>,
        );
        continue;
      }

      // Standalone display math block: $$...$$ or \[...\]
      const trimmed = line.trim();
      if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) {
        const closeDelim = trimmed.startsWith('$$') ? '$$' : '\\]';
        const openLen = 2;
        if (trimmed.length > openLen + closeDelim.length && trimmed.endsWith(closeDelim)) {
          nodes.push(
            <MathSegment
              key={`b-${blockId++}`}
              tex={trimmed.slice(openLen, -closeDelim.length)}
              display
            />,
          );
          i++;
          continue;
        }
        if (trimmed === '$$' || trimmed === '\\[') {
          const mathLines: string[] = [];
          let j = i + 1;
          while (j < lines.length && lines[j].trim() !== closeDelim) {
            mathLines.push(lines[j]);
            j++;
          }
          if (j < lines.length) {
            nodes.push(<MathSegment key={`b-${blockId++}`} tex={mathLines.join('\n')} display />);
            i = j + 1;
            continue;
          }
        }
      }

      // Headings
      const heading = /^#{1,4}\s+(.+)$/.exec(trimmed);
      if (heading) {
        const k = `b-${blockId++}`;
        nodes.push(
          <h4 key={k} className="assistant-md-heading">
            {renderInline(heading[1], k)}
          </h4>,
        );
        i++;
        continue;
      }

      // Blockquote
      if (trimmed.startsWith('>')) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        const k = `b-${blockId++}`;
        nodes.push(
          <blockquote key={k} className="assistant-md-quote">
            {renderInline(quoteLines.join(' '), k)}
          </blockquote>,
        );
        continue;
      }

      // Unordered list
      if (/^\s*[-*]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
          i++;
        }
        const k = `b-${blockId++}`;
        nodes.push(
          <ul key={k} className="assistant-md-list">
            {items.map((item, idx) => (
              <li key={`${k}-${idx}`}>{renderInline(item, `${k}-${idx}`)}</li>
            ))}
          </ul>,
        );
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
          i++;
        }
        const k = `b-${blockId++}`;
        nodes.push(
          <ol key={k} className="assistant-md-list">
            {items.map((item, idx) => (
              <li key={`${k}-${idx}`}>{renderInline(item, `${k}-${idx}`)}</li>
            ))}
          </ol>,
        );
        continue;
      }

      // Paragraph
      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith('```') &&
        !/^#{1,4}\s+/.test(lines[i].trim()) &&
        !lines[i].trim().startsWith('>') &&
        !/^\s*[-*]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        lines[i].trim() !== '$$' &&
        lines[i].trim() !== '\\['
      ) {
        paraLines.push(lines[i].trim());
        i++;
      }
      const k = `b-${blockId++}`;
      nodes.push(<p key={k}>{renderInline(paraLines.join(' '), k)}</p>);
    }

    return nodes;
  }, [content]);

  return <div className="assistant-markdown">{blocks}</div>;
}

function EditDiff({ before, after }: { before: string; after: string }) {
  const diff = useMemo(() => (before && after ? diffWords(before, after) : null), [before, after]);
  const show = (pieces: { changed: boolean; text: string }[], Mark: 'del' | 'ins') =>
    pieces.map((x, idx) =>
      x.changed ? <Mark key={idx}>{x.text}</Mark> : <span key={idx}>{x.text}</span>,
    );

  return (
    <div className="assistant-diff">
      <p className="change">
        <span>Before: </span>
        {diff ? show(diff.was, 'del') : <del>{before}</del>}
      </p>
      <p className="change">
        <span>After: </span>
        {diff ? show(diff.now, 'ins') : <ins>{after}</ins>}
      </p>
    </div>
  );
}

export function AssistantPanel({
  projectId,
  fileId,
  filePath,
  canReview,
  isOwner,
  canWrite = false,
  onOpenSettings,
  onProposalCreated,
}: AssistantPanelProps) {
  const [editor, setEditor] = useState<ActiveEditorBridge | null>(() => activeEditor());
  const [diagnostics, setDiagnostics] = useState<WorkspaceDiagnostic[]>(() => getDiagnostics());
  const [attachedSelection, setAttachedSelection] = useState<EditorSelectionContext | null>(() => {
    const last = getLastDrawerRequest();
    if (last?.mode === 'assistant' && last.selection && last.selection.words.length > 0) {
      return last.selection;
    }
    const sel = activeEditor()?.selection();
    return sel && sel.words.length > 0 ? sel : null;
  });
  const [attachedDiagnostic, setAttachedDiagnostic] = useState<WorkspaceDiagnostic | null>(() => {
    const last = getLastDrawerRequest();
    if (last?.mode === 'assistant' && last.diagnostic) return last.diagnostic;
    return firstErrorDiagnostic(getDiagnostics());
  });
  const [diagnosticDismissed, setDiagnosticDismissed] = useState(false);
  const [includeContext, setIncludeContext] = useState(true);
  const [prompt, setPrompt] = useState(() => {
    const last = getLastDrawerRequest();
    if (last?.mode === 'assistant') {
      if (last.prompt) return last.prompt;
      if (last.action === 'fix' && last.diagnostic) return 'Fix this build error.';
    }
    return '';
  });
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeProvider, setActiveProvider] = useState<AssistantProvider | null>(null);
  const [busy, setBusy] = useState(false);
  const [cardState, setCardState] = useState<Record<string, EditCardStatus>>({});

  const promptRef = useRef<HTMLTextAreaElement>(null);
  const streamEndRef = useRef<HTMLDivElement>(null);
  const lastHandledReqRef = useRef<DrawerRequest | null>(getLastDrawerRequest());
  const sendingRef = useRef(false);
  const copyTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const activeFileId = editor?.fileId || fileId;
  const activeFilePath = editor?.path || filePath;
  const effectiveDiagnostic =
    attachedDiagnostic ?? (!diagnosticDismissed ? firstErrorDiagnostic(diagnostics) : null);

  useEffect(() => onActiveEditor(setEditor), []);

  useEffect(() => {
    return onDiagnostics((next) => {
      setDiagnostics(next);
      const err = firstErrorDiagnostic(next);
      if (err) {
        setDiagnosticDismissed(false);
        setAttachedDiagnostic(err);
      } else {
        setAttachedDiagnostic(null);
      }
    });
  }, []);

  useEffect(() => {
    const applyRequest = (req: DrawerRequest) => {
      if (req.mode !== 'assistant') return;
      if (req.selection && req.selection.words.length > 0) {
        setAttachedSelection(req.selection);
      } else if (req.action === 'review' || req.action === 'propose') {
        const currentSel = activeEditor()?.selection();
        if (currentSel && currentSel.words.length > 0) {
          setAttachedSelection(currentSel);
        }
      }
      if (req.diagnostic) {
        setAttachedDiagnostic(req.diagnostic);
        setDiagnosticDismissed(false);
      }
      if (typeof req.prompt === 'string') {
        setPrompt(req.prompt);
      } else if (req.action === 'fix') {
        setPrompt('Fix this build error.');
      }
      requestAnimationFrame(() => {
        promptRef.current?.focus();
      });
    };

    const initial = getLastDrawerRequest();
    if (initial && initial !== lastHandledReqRef.current && initial.mode === 'assistant') {
      lastHandledReqRef.current = initial;
      applyRequest(initial);
    }

    return onOpenDrawer((req) => {
      lastHandledReqRef.current = req;
      applyRequest(req);
    });
  }, []);

  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages, busy]);

  useEffect(() => {
    const timers = copyTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const openSettings = () => {
    onOpenSettings?.();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('paperweave:open-settings'));
    }
  };

  const sendPrompt = async (
    rawPrompt: string,
    opts?: { diagnostic?: WorkspaceDiagnostic | null },
  ) => {
    const text = rawPrompt.trim();
    if (!text || !canReview || sendingRef.current) return;
    sendingRef.current = true;
    setBusy(true);

    const useSelection =
      attachedSelection && attachedSelection.words.length > 0 ? attachedSelection : null;
    const targetFileId = useSelection?.fileId || activeFileId;
    const targetFilePath = useSelection?.path || activeFilePath;
    const diagnosticToSend = opts?.diagnostic !== undefined ? opts.diagnostic : effectiveDiagnostic;

    const contextTags: string[] = [targetFilePath];
    if (useSelection) contextTags.push('selection');
    if (diagnosticToSend) contextTags.push('build error');

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: 'user',
      content: text,
      contextSummary: contextTags.join(' · '),
    };

    const history = messages
      .filter((m) => !m.error && m.content.trim().length > 0)
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setPrompt('');

    try {
      const res = await fetch(`/projects/${projectId}/assistant`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fileId: targetFileId,
          prompt: text,
          ...(useSelection && useSelection.fileId === targetFileId
            ? { from: useSelection.from, to: useSelection.to }
            : {}),
          includeContext,
          ...(diagnosticToSend ? { diagnostic: diagnosticToSend } : {}),
          history,
        }),
      }).catch(() => null);

      if (!res) {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: '',
            error: 'Could not reach the assistant. Check the connection and try again.',
          },
        ]);
        return;
      }

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: '',
            error: body?.error || 'Could not get a response from the assistant. Try again.',
          },
        ]);
        return;
      }

      const data = (await res.json()) as AssistantReplyPayload;
      setActiveProvider(data.provider ?? null);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: 'assistant',
          content: data.reply,
          edits: data.edits,
          model: data.model,
        },
      ]);
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendPrompt(prompt);
  };

  const handleProposeEdit = async (cardKey: string, edit: AssistantEdit, model?: string) => {
    setCardState((prev) => ({
      ...prev,
      [cardKey]: { ...prev[cardKey], proposing: true, error: undefined },
    }));

    const res = await fetch(`/projects/${projectId}/assistant`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'propose',
        edit: {
          fileId: edit.fileId,
          before: edit.before,
          after: edit.after,
          reason: edit.reason,
          model,
        },
      }),
    }).catch(() => null);

    if (!res || !res.ok) {
      const body = (await res?.json().catch(() => null)) as { error?: string } | null;
      setCardState((prev) => ({
        ...prev,
        [cardKey]: {
          ...prev[cardKey],
          proposing: false,
          error:
            body?.error ||
            'Could not add to Proposed changes. Check your connection and try again.',
        },
      }));
      return;
    }

    const curMarks = marks();
    setMarks({
      edits: curMarks?.edits ?? '',
      review: `assistant-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    });
    activeEditor()?.refreshMarks?.();
    onProposalCreated?.();

    setCardState((prev) => ({
      ...prev,
      [cardKey]: { ...prev[cardKey], proposing: false, proposed: true, error: undefined },
    }));
  };

  const handleInsertAtCursor = (cardKey: string, edit: AssistantEdit) => {
    if (!canWrite) return;
    const bridge = activeEditor();
    if (!bridge) {
      setCardState((prev) => ({
        ...prev,
        [cardKey]: { ...prev[cardKey], error: 'Open an editable file to insert at cursor.' },
      }));
      return;
    }
    bridge.insertAtCursor(edit.after);
    setCardState((prev) => ({
      ...prev,
      [cardKey]: { ...prev[cardKey], inserted: true, error: undefined },
    }));
  };

  const handleCopyLatex = async (cardKey: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    const existing = copyTimersRef.current.get(cardKey);
    if (existing) clearTimeout(existing);
    setCardState((prev) => ({
      ...prev,
      [cardKey]: { ...prev[cardKey], copied: true },
    }));
    const timer = setTimeout(() => {
      setCardState((prev) => ({
        ...prev,
        [cardKey]: { ...prev[cardKey], copied: false },
      }));
      copyTimersRef.current.delete(cardKey);
    }, 2000);
    copyTimersRef.current.set(cardKey, timer);
  };

  const providerChipLabel = activeProvider ? PROVIDER_CHIP_LABEL[activeProvider] : undefined;

  return (
    <section className="assistant-panel" aria-label="Manuscript assistant" data-assistant>
      <header className="assistant-head">
        <div className="assistant-title-row">
          <span className="assistant-title">
            <Icon icon={Sparkles} className="text-model" />
            <span>Assistant</span>
          </span>
          {messages.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                setMessages([]);
                setActiveProvider(null);
                setCardState({});
              }}
              aria-label="Clear conversation"
            >
              <Icon icon={Trash2} />
              Clear
            </Button>
          )}
        </div>
        <p className="assistant-subtitle">
          Edits stay in Proposed changes until reviewed — never written silently.
        </p>
        {providerChipLabel && (
          <Badge variant="model" className="mt-0.5 max-w-full whitespace-normal">
            <KeyRound aria-hidden="true" />
            <span>Last reply · {providerChipLabel}</span>
          </Badge>
        )}
      </header>

      {!canReview && (
        <div className="assistant-privacy-gate" role="region" aria-label="AI privacy setting">
          <div className="assistant-privacy-head">
            <Icon icon={ShieldCheck} />
            <strong>AI assistance is off for this paper</strong>
          </div>
          <p>
            No manuscript text, outline, or bibliography is sent to any external AI provider until
            enabled.
          </p>
          {isOwner ? (
            <Button type="button" size="sm" onClick={openSettings}>
              Enable in Settings
            </Button>
          ) : (
            <p className="assistant-note">Ask the paper owner to enable it in Settings.</p>
          )}
        </div>
      )}

      <div className="assistant-context" aria-label="Attached context">
        <div className="assistant-chips">
          <span className="assistant-chip" title={`Active file: ${activeFilePath}`}>
            <Icon icon={FileText} />
            <span className="assistant-chip-text">{activeFilePath}</span>
          </span>

          {attachedSelection && (
            <span
              className="assistant-chip assistant-chip-selection"
              title={attachedSelection.words}
            >
              <Icon icon={Quote} />
              <span className="assistant-chip-text">“{previewWords(attachedSelection.words)}”</span>
              <button
                type="button"
                className="assistant-chip-remove"
                aria-label="Remove selected passage"
                onClick={() => setAttachedSelection(null)}
              >
                <Icon icon={X} />
              </button>
            </span>
          )}

          {effectiveDiagnostic && (
            <span
              className="assistant-chip assistant-chip-error"
              title={diagnosticSummary(effectiveDiagnostic)}
            >
              <Icon icon={TriangleAlert} />
              <span className="assistant-chip-text">
                {previewWords(diagnosticSummary(effectiveDiagnostic), 52)}
              </span>
              <button
                type="button"
                className="assistant-chip-remove"
                aria-label="Remove build error"
                onClick={() => {
                  setAttachedDiagnostic(null);
                  setDiagnosticDismissed(true);
                }}
              >
                <Icon icon={X} />
              </button>
            </span>
          )}
        </div>

        <label className="assistant-context-toggle">
          <input
            type="checkbox"
            checked={includeContext}
            onChange={(e) => setIncludeContext(e.target.checked)}
          />
          <span>Include paper outline &amp; bibliography</span>
        </label>
      </div>

      <div className="assistant-quick-actions" role="group" aria-label="Quick actions">
        {QUICK_ACTIONS.map((action) => {
          const missingError = Boolean(action.requiresError && !effectiveDiagnostic);
          const disabled = !canReview || busy || missingError;
          return (
            <button
              key={action.id}
              type="button"
              className="assistant-action-chip"
              disabled={disabled}
              title={
                missingError
                  ? 'No build error to fix'
                  : !canReview
                    ? 'Enable AI assistance in Settings first'
                    : action.label
              }
              onClick={() => {
                if (action.mode === 'populate') {
                  setPrompt(action.prompt);
                  promptRef.current?.focus();
                } else {
                  void sendPrompt(action.prompt, {
                    diagnostic: action.requiresError ? effectiveDiagnostic : undefined,
                  });
                }
              }}
            >
              {action.label}
            </button>
          );
        })}
      </div>

      <div className="assistant-stream" aria-live="polite" aria-label="Conversation">
        {messages.length === 0 ? (
          <div className="assistant-empty">
            <p>
              Ask about structure, proofs, citations, or build errors. Suggested changes appear as
              review cards.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <article
              key={msg.id}
              className={`assistant-msg ${msg.role === 'user' ? 'assistant-msg-user' : 'assistant-msg-bot'}`}
            >
              <div className="assistant-msg-meta">
                <span>{msg.role === 'user' ? 'You' : 'Assistant'}</span>
                {msg.contextSummary && (
                  <span className="assistant-msg-ctx">{msg.contextSummary}</span>
                )}
              </div>

              {msg.error ? (
                <p className="assistant-msg-error" role="alert">
                  {msg.error}
                </p>
              ) : msg.role === 'user' ? (
                <p className="assistant-msg-plain">{msg.content}</p>
              ) : (
                <AssistantMarkdown content={msg.content} />
              )}

              {msg.edits && msg.edits.length > 0 && (
                <ul className="assistant-edits" aria-label="Suggested edits">
                  {msg.edits.map((edit, idx) => {
                    const cardKey = `${msg.id}-${idx}`;
                    const state = cardState[cardKey] ?? {};
                    return (
                      <li key={cardKey}>
                        <article
                          className="assistant-edit-card"
                          aria-label={`Suggested edit for ${edit.path}`}
                        >
                          <div className="assistant-edit-head">
                            <span className="assistant-edit-file">{edit.path}</span>
                            {edit.flags.length > 0 && (
                              <span className="assistant-material-badge">
                                <Icon icon={TriangleAlert} />
                                Material change
                              </span>
                            )}
                          </div>

                          <EditDiff before={edit.before} after={edit.after} />

                          {edit.reason && <p className="assistant-edit-reason">{edit.reason}</p>}

                          {edit.flags.length > 0 && (
                            <div className="assistant-edit-flags" role="note">
                              <strong>
                                This changes more than the wording. Check before proposing:
                              </strong>
                              <ul>
                                {edit.flags.map((flag) => (
                                  <li key={flag}>{flag}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {state.error && (
                            <p className="assistant-msg-error" role="alert">
                              {state.error}
                            </p>
                          )}

                          <div className="assistant-edit-actions">
                            <Button
                              type="button"
                              size="sm"
                              variant={state.proposed ? 'secondary' : 'default'}
                              disabled={state.proposing || state.proposed}
                              onClick={() => void handleProposeEdit(cardKey, edit, msg.model)}
                            >
                              {state.proposed ? (
                                <>
                                  <Icon icon={Check} />
                                  Proposed
                                </>
                              ) : state.proposing ? (
                                'Sending…'
                              ) : (
                                'Send to Proposed changes'
                              )}
                            </Button>

                            {canWrite && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={!editor}
                                title={
                                  editor
                                    ? 'Insert LaTeX at the cursor'
                                    : 'Open an editable file first'
                                }
                                onClick={() => handleInsertAtCursor(cardKey, edit)}
                              >
                                <Icon icon={CornerDownLeft} />
                                {state.inserted ? 'Inserted' : 'Insert at cursor'}
                              </Button>
                            )}

                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => void handleCopyLatex(cardKey, edit.after)}
                            >
                              <Icon icon={state.copied ? Check : Copy} />
                              {state.copied ? 'Copied' : 'Copy LaTeX'}
                            </Button>
                          </div>
                        </article>
                      </li>
                    );
                  })}
                </ul>
              )}
            </article>
          ))
        )}
        {busy && (
          <p className="assistant-thinking" role="status">
            Thinking…
          </p>
        )}
        <div ref={streamEndRef} />
      </div>

      <form className="assistant-composer" onSubmit={handleSubmit}>
        <label className="assistant-composer-label" htmlFor="assistant-prompt-input">
          Ask about your manuscript
        </label>
        <textarea
          ref={promptRef}
          id="assistant-prompt-input"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void sendPrompt(prompt);
            }
          }}
          placeholder={
            canReview
              ? 'Ask a question or describe a LaTeX change…'
              : 'Enable AI assistance in Settings to ask questions'
          }
          rows={3}
          maxLength={2000}
          disabled={!canReview || busy}
        />
        <div className="assistant-composer-foot">
          <span className="assistant-composer-hint">Enter to send · Shift+Enter for new line</span>
          <Button
            type="submit"
            size="sm"
            disabled={!canReview || busy || !prompt.trim()}
            aria-label="Send message"
          >
            <Icon icon={Send} />
            Send
          </Button>
        </div>
      </form>
    </section>
  );
}

export default AssistantPanel;
