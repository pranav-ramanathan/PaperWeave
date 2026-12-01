// Manuscript-aware AI assistant: answers questions and proposes targeted LaTeX edits with
// bounded project context and CLAIM_RULES material-change safety flags. Never mutates files
// directly; edits route into Proposed Changes only when an author explicitly proposes them.
//
// Text leaves this service only here, and only when all three hold: the deployment has named
// a provider (MODEL_PROVIDER=anthropic), it has credentials, and the paper's owner has allowed
// it.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { bibEntries, describeEntry, includeGraph, parse } from '@paperweave/latex';
import type pg from 'pg';
import * as Y from 'yjs';
import { z } from 'zod';
import { authorize } from './authz.ts';
import type { BlobStore } from './blobs.ts';
import { CLAIM_RULES, claimChanges, describeClaimChange, sentenceAround } from './claims.ts';
import { AppError } from './errors.ts';
import { lineNumbers, texFiles } from './labels.ts';
import { familySql, id } from './projects.ts';
import { propose } from './proposals.ts';
import { loadUpdates, TEXT } from './sync.ts';

const MODEL = 'claude-opus-5-5';
/** How many assistant requests one paper (and its versions) may make in an hour. */
export const ASSISTANT_PER_HOUR = 30;
/** Maximum prompt length accepted from the user. */
export const MAX_PROMPT = 2000;
/** Maximum active file / selection window characters sent to the model. */
export const MAX_ACTIVE_CONTEXT = 8000;
export const MAX_OUTLINE_CONTEXT = 2500;
export const MAX_BIB_CONTEXT = 2500;
export const MAX_GLOSSARY_CONTEXT = 1000;
export const MAX_HISTORY_TURNS = 8;
export const MAX_HISTORY_CHARS = 2000;
const MAX_EDIT_CHARS = 20_000;

export type AssistantEdit = {
  fileId: string;
  path: string;
  before: string;
  after: string;
  reason: string;
  flags: string[];
};

export type AssistantResponse = {
  reply: string;
  edits: AssistantEdit[];
  model: string;
};

export type AssistantDiagnostic = {
  severity: 'error' | 'warning' | 'info';
  message: string;
  file?: string;
  line?: number;
};

export type AskAssistant = (req: {
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
}) => Promise<{
  reply: string;
  edits: { fileId: string; path: string; before: string; after: string; reason: string }[];
  model: string;
}>;

export type AssistantInput = {
  prompt: unknown;
  fileId?: unknown;
  from?: unknown;
  to?: unknown;
  includeContext?: unknown;
  diagnostic?: unknown;
  history?: unknown;
};

const AssistantOutput = z.object({
  reply: z
    .string()
    .describe(
      'Helpful, concise response for the author in Markdown with inline LaTeX where helpful.',
    ),
  edits: z.array(
    z.object({
      fileId: z.string().describe('The UUID of the target file from the provided file list.'),
      path: z.string().describe('The path of the target file, e.g. main.tex.'),
      before: z
        .string()
        .describe(
          'The exact verbatim stretch of LaTeX in that file to replace, copied character for character so it occurs exactly once.',
        ),
      after: z.string().describe('What it should say instead, as valid LaTeX.'),
      reason: z.string().describe('Why this edit helps, in one or two sentences.'),
    }),
  ),
});

const SYSTEM = `You are a manuscript-aware scientific writing and LaTeX assistant inside PaperWeave.

Help authors revise prose, fix LaTeX compile errors, draft equations or tables, and verify clarity and citations.

When suggesting changes to the manuscript:
- Put concrete changes in the structured "edits" list, never silently assuming anything is applied. Every edit is reviewed as a Proposed Change by the author.
- Copy the exact verbatim stretch from the target file into "before", character for character, long enough to occur only once in that file.
- Provide the target file's "fileId" and "path", the replacement LaTeX in "after", and a short plain "reason".
- Preserve the paper's meaning unless the author explicitly asks to change a claim; do not invent citations, numbers, or experimental results.
- Keep your reply concise and grounded in the manuscript context provided.`;

/** Ask Claude. Used unless a test supplies its own `opts.ask`. */
const askAnthropic: AskAssistant = async ({ system, messages }) => {
  const client = new Anthropic();
  const response = await client.beta.messages
    .parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system,
      output_config: { effort: 'medium', format: betaZodOutputFormat(AssistantOutput) },
      messages,
    })
    .catch((err: unknown) => {
      // Nothing of the manuscript is in these messages, and nothing of the error is logged.
      if (
        err instanceof Anthropic.AuthenticationError ||
        err instanceof Anthropic.PermissionDeniedError
      )
        throw new AppError('unavailable', 'The assistant is not set up.');
      if (err instanceof Anthropic.RateLimitError)
        throw new AppError('unavailable', 'The model is busy. Try again in a minute.');
      if (err instanceof Anthropic.APIError)
        throw new AppError('unavailable', 'The model did not answer. Try again.');
      throw err;
    });
  if (response.stop_reason === 'refusal')
    throw new AppError('unavailable', 'The model declined to answer this request.');
  if (response.stop_reason === 'max_tokens' || !response.parsed_output)
    throw new AppError('unavailable', 'The model did not finish. Try a shorter request.');
  return {
    reply: response.parsed_output.reply,
    edits: response.parsed_output.edits,
    model: response.model,
  };
};

function capText(text: string, max: number): string {
  if (text.length <= max) return text;
  const suffix = '\n...[truncated]';
  if (max <= suffix.length) return text.slice(0, max);
  return text.slice(0, max - suffix.length) + suffix;
}

function headingTitle(text: string, pieces: { k: string; s: number; e: number; ch?: string }[]) {
  return pieces
    .map((p) => {
      if (p.k === 'esc') return p.ch ?? '';
      if (p.k === 'ws') return ' ';
      if (p.k === 'text' || p.k === 'atom') return text.slice(p.s, p.e);
      return '';
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodePos(v: unknown): Uint8Array {
  const buf =
    v instanceof Uint8Array
      ? v
      : typeof v === 'string' && v.length > 0 && v.length <= 200
        ? new Uint8Array(Buffer.from(v, 'base64'))
        : null;
  if (!buf || !buf.length || buf.length > 100)
    throw new AppError('invalid_input', 'Invalid selection range.');
  return buf;
}

function locateYjs(doc: Y.Doc, text: Y.Text, encoded: Uint8Array): number {
  try {
    const found = Y.createAbsolutePositionFromRelativePosition(
      Y.decodeRelativePosition(encoded),
      doc,
    );
    return found?.type === text ? found.index : -1;
  } catch {
    return -1;
  }
}

function buildActiveContext(
  file: { id: string; path: string; text: string },
  selection: { from: number; to: number } | null,
): string {
  const src = file.text;
  if (!selection) {
    const body = capText(src, MAX_ACTIVE_CONTEXT);
    return `Active file: ${file.path} (fileId: ${file.id})\n\`\`\`latex\n${body}\n\`\`\``;
  }

  const { from, to } = selection;
  const selText = src.slice(from, to);
  const shownSelection = capText(selText, MAX_ACTIVE_CONTEXT);
  const rem = MAX_ACTIVE_CONTEXT - shownSelection.length;
  let beforeLen = Math.min(from, Math.floor(rem / 2));
  const afterLen = Math.min(src.length - to, rem - beforeLen);
  beforeLen = Math.min(from, rem - afterLen);
  const beforeText = beforeLen > 0 ? src.slice(from - beforeLen, from) : '';
  const afterText = afterLen > 0 ? src.slice(to, to + afterLen) : '';

  const lineOf = lineNumbers(src);
  const parts: string[] = [`Active file: ${file.path} (fileId: ${file.id})`];
  if (beforeText) {
    parts.push(
      `Context before selection (lines ${lineOf(from - beforeLen)}-${lineOf(from - 1)}):\n\`\`\`latex\n${beforeText}\n\`\`\``,
    );
  }
  if (shownSelection) {
    parts.push(
      `Selected passage (lines ${lineOf(from)}-${lineOf(Math.max(from, to - 1))}):\n\`\`\`latex\n${shownSelection}\n\`\`\``,
    );
  }
  if (afterText) {
    parts.push(
      `Context after selection (lines ${lineOf(to)}-${lineOf(to + afterLen - 1)}):\n\`\`\`latex\n${afterText}\n\`\`\``,
    );
  }
  return parts.join('\n\n');
}

function buildOutline(files: { id: string; path: string; root: boolean; text: string }[]): string {
  if (!files.length) return '';
  const root = files.find((f) => f.root);
  const orderedPaths = root
    ? includeGraph(Object.fromEntries(files.map((f) => [f.path, f.text])), root.path).order
    : files.map((f) => f.path);
  const seen = new Set(orderedPaths);
  const ordered = [
    ...orderedPaths
      .map((p) => files.find((f) => f.path === p))
      .filter((f): f is NonNullable<typeof f> => !!f),
    ...files.filter((f) => !seen.has(f.path)),
  ];

  const lines: string[] = [];
  let chars = 0;
  for (const file of ordered) {
    const parsed = parse(file.text);
    const lineOf = lineNumbers(file.text);
    for (const block of parsed.blocks) {
      if (block.body.kind !== 'heading') continue;
      const title = headingTitle(block.body.text, block.body.pieces) || block.body.text;
      const indent = '  '.repeat(Math.max(0, block.body.level - 1));
      const row = `${indent}- ${title} (${file.path}:${lineOf(block.start)})`;
      if (chars + row.length + 1 > MAX_OUTLINE_CONTEXT || lines.length >= 80) {
        lines.push('... (outline truncated)');
        return lines.join('\n');
      }
      lines.push(row);
      chars += row.length + 1;
    }
  }
  return lines.join('\n');
}

function buildBibliography(bibFiles: { path: string; text: string }[]): string {
  const lines: string[] = [];
  let chars = 0;
  for (const file of bibFiles) {
    for (const entry of bibEntries(file.text)) {
      const row = `- ${entry.key}: ${describeEntry(entry)}`;
      if (chars + row.length + 1 > MAX_BIB_CONTEXT || lines.length >= 100) {
        lines.push('... (bibliography truncated)');
        return lines.join('\n');
      }
      lines.push(row);
      chars += row.length + 1;
    }
  }
  return lines.join('\n');
}

function buildGlossary(raw: unknown): string {
  if (!Array.isArray(raw)) return '';
  const terms: string[] = [];
  let chars = 0;
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) continue;
    const term = item.trim();
    const added = (terms.length ? 2 : 0) + term.length;
    if (chars + added > MAX_GLOSSARY_CONTEXT || terms.length >= 80) break;
    terms.push(term);
    chars += added;
  }
  return terms.join(', ');
}

function parseDiagnostic(raw: unknown): AssistantDiagnostic | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object') throw new AppError('invalid_input', 'Invalid diagnostic.');
  const d = raw as Record<string, unknown>;
  if (typeof d.message !== 'string' || !d.message.trim())
    throw new AppError('invalid_input', 'Diagnostic needs a message.');
  const severity =
    d.severity === 'error' || d.severity === 'warning' || d.severity === 'info'
      ? d.severity
      : 'error';
  return {
    severity,
    message: d.message.trim().slice(0, 1000),
    ...(typeof d.file === 'string' && d.file.trim() ? { file: d.file.trim().slice(0, 260) } : {}),
    ...(typeof d.line === 'number' && Number.isInteger(d.line) && d.line > 0
      ? { line: d.line }
      : {}),
  };
}

function parseHistory(raw: unknown): { role: 'user' | 'assistant'; content: string }[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new AppError('invalid_input', 'History must be an array.');
  const clean: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const turn of raw.slice(-MAX_HISTORY_TURNS)) {
    if (!turn || typeof turn !== 'object') continue;
    const t = turn as Record<string, unknown>;
    if (t.role !== 'user' && t.role !== 'assistant') continue;
    if (typeof t.content !== 'string' || !t.content.trim()) continue;
    clean.push({ role: t.role, content: capText(t.content.trim(), MAX_HISTORY_CHARS) });
  }
  return clean;
}

/**
 * Ask the manuscript-aware assistant about the paper, an active file or selection, or a build
 * diagnostic. Returns a reply and validated edit suggestions flagged with `CLAIM_RULES`. Never
 * modifies any file directly.
 */
export async function askAssistant(
  pool: pg.Pool,
  store: BlobStore,
  userId: string,
  projectId: string,
  input: AssistantInput,
  opts: { ask?: AskAssistant; provider?: string; perHour?: number } = {},
): Promise<AssistantResponse> {
  await authorize(pool, userId, id(projectId), 'proposal.create');
  const paper = (
    await pool.query('select model_processing, glossary from projects where id = $1', [projectId])
  ).rows[0] as { model_processing: boolean; glossary: unknown } | undefined;
  if (!paper) throw new AppError('not_found', 'No such project.');
  if (!paper.model_processing)
    throw new AppError(
      'permission_denied',
      'The owner of this paper has not allowed its text to be sent to a model.',
    );
  if (!opts.ask && (opts.provider ?? process.env.MODEL_PROVIDER) !== 'anthropic')
    throw new AppError('unavailable', 'The assistant is not set up.');

  if (typeof input.prompt !== 'string' || !input.prompt.trim())
    throw new AppError('invalid_input', 'Ask a question or describe what you want to change.');
  const prompt = input.prompt.trim();
  if (prompt.length > MAX_PROMPT)
    throw new AppError('invalid_input', `Keep your prompt under ${MAX_PROMPT} characters.`);

  const diagnostic = parseDiagnostic(input.diagnostic);
  const history = parseHistory(input.history);
  const includeContext = input.includeContext !== false;

  const files = await texFiles(pool, store, projectId);
  let activeFile: { id: string; path: string; root: boolean; text: string } | undefined;
  if (input.fileId !== undefined && input.fileId !== null && input.fileId !== '') {
    const wantedId = id(input.fileId);
    activeFile = files.find((f) => f.id === wantedId);
    if (!activeFile) {
      const extra = (
        await pool.query(
          'select id, path from files where id = $1 and project_id = $2 and eol is not null',
          [wantedId, projectId],
        )
      ).rows[0] as { id: string; path: string } | undefined;
      if (!extra) throw new AppError('not_found', 'No such file.');
      const doc = new Y.Doc();
      for (const update of await loadUpdates(pool, store, extra.id)) Y.applyUpdate(doc, update);
      activeFile = {
        id: extra.id,
        path: extra.path,
        root: false,
        text: doc.getText(TEXT).toString(),
      };
    }
  } else {
    activeFile = files.find((f) => f.root) ?? files[0];
  }

  let selectionRange: { from: number; to: number } | null = null;
  if (
    (input.from !== undefined && input.from !== null) ||
    (input.to !== undefined && input.to !== null)
  ) {
    if (!activeFile) throw new AppError('invalid_input', 'Choose a file for the selection.');
    const [fromEnc, toEnc] = [decodePos(input.from), decodePos(input.to)];
    const doc = new Y.Doc();
    for (const update of await loadUpdates(pool, store, activeFile.id)) Y.applyUpdate(doc, update);
    const text = doc.getText(TEXT);
    const [absFrom, absTo] = [locateYjs(doc, text, fromEnc), locateYjs(doc, text, toEnc)];
    if (absFrom < 0 || absTo < 0)
      throw new AppError('conflict', 'That text has not been saved yet. Try again in a moment.');
    if (absTo < absFrom) throw new AppError('invalid_input', 'Invalid selection range.');
    activeFile = { ...activeFile, text: text.toString() };
    selectionRange = { from: absFrom, to: absTo };
  }

  // Counted before asking, so that a request that fails still counts against the hour.
  const perHour = opts.perHour ?? ASSISTANT_PER_HOUR;
  const recent = await pool.query(
    `select count(*)::int as n from model_requests
     where project_id in ${familySql('$1')} and created_at > now() - interval '1 hour'`,
    [projectId],
  );
  if (recent.rows[0].n >= perHour)
    throw new AppError(
      'conflict',
      `This paper has asked for ${perHour} model requests in the last hour. Try again in a little while.`,
    );
  await pool.query('insert into model_requests (project_id, user_id) values ($1, $2)', [
    projectId,
    userId,
  ]);

  const contextSections: string[] = [];
  if (activeFile) contextSections.push(buildActiveContext(activeFile, selectionRange));
  if (diagnostic) {
    const loc = diagnostic.file
      ? ` (${diagnostic.file}${diagnostic.line ? `:${diagnostic.line}` : ''})`
      : '';
    contextSections.push(`Build ${diagnostic.severity}${loc}:\n${diagnostic.message}`);
  }
  if (includeContext) {
    if (files.length) {
      const fileList = files
        .slice(0, 50)
        .map((f) => `- ${f.path} (fileId: ${f.id})${f.root ? ' [root]' : ''}`)
        .join('\n');
      contextSections.push(`Paper files:\n${fileList}`);
    }
    const outline = buildOutline(files);
    if (outline) contextSections.push(`Paper outline:\n${outline}`);
    const bibs = await texFiles(pool, store, projectId, false, '\\.bib$');
    const bibText = buildBibliography(bibs);
    if (bibText) contextSections.push(`Bibliography entries:\n${bibText}`);
    const glossary = buildGlossary(paper.glossary);
    if (glossary) contextSections.push(`Paper's own terms: ${glossary}`);
  }

  const userContent = contextSections.length
    ? `${contextSections.join('\n\n')}\n\nAuthor request:\n${prompt}`
    : prompt;

  const raw = await (opts.ask ?? askAnthropic)({
    system: SYSTEM,
    messages: [...history, { role: 'user', content: userContent }],
  });

  const byId = new Map(files.map((f) => [f.id, f]));
  const byPath = new Map(files.map((f) => [f.path, f]));
  if (activeFile) {
    byId.set(activeFile.id, activeFile);
    byPath.set(activeFile.path, activeFile);
  }

  const edits: AssistantEdit[] = [];
  for (const e of Array.isArray(raw.edits) ? raw.edits : []) {
    if (!e || typeof e !== 'object') continue;
    const target =
      (typeof e.fileId === 'string' ? byId.get(e.fileId) : undefined) ??
      (typeof e.path === 'string' ? byPath.get(e.path) : undefined);
    if (!target) continue;
    if (typeof e.before !== 'string' || typeof e.after !== 'string') continue;
    if (!e.before || e.before === e.after) continue;
    if (e.before.includes('\r') || e.after.includes('\r')) continue;
    if (e.before.length > MAX_EDIT_CHARS || e.after.length > MAX_EDIT_CHARS) continue;
    const at = target.text.indexOf(e.before);
    if (at < 0 || target.text.indexOf(e.before, at + 1) >= 0) continue;
    const [start, end] = sentenceAround(target.text, at, at + e.before.length);
    const flags = claimChanges(
      target.text.slice(start, end),
      target.text.slice(start, at) + e.after + target.text.slice(at + e.before.length, end),
    ).map(describeClaimChange);
    edits.push({
      fileId: target.id,
      path: target.path,
      before: e.before,
      after: e.after,
      reason: typeof e.reason === 'string' ? e.reason.trim().slice(0, 1000) : '',
      flags,
    });
  }

  return {
    reply: typeof raw.reply === 'string' ? raw.reply : '',
    edits,
    model: typeof raw.model === 'string' && raw.model ? raw.model : MODEL,
  };
}

/**
 * Convert an assistant edit suggestion into a reviewable PaperWeave Proposal against the live
 * file Yjs document. Never mutates the manuscript directly.
 */
export async function proposeAssistantEdit(
  pool: pg.Pool,
  store: BlobStore,
  userId: string,
  projectId: string,
  input: { fileId: string; before: string; after: string; reason: string; model?: string },
): Promise<{ id: string }> {
  await authorize(pool, userId, id(projectId), 'proposal.create');
  const fileId = id(input.fileId);
  const file = (
    await pool.query('select 1 from files where id = $1 and project_id = $2 and eol is not null', [
      fileId,
      projectId,
    ])
  ).rows[0];
  if (!file) throw new AppError('not_found', 'No such file.');
  if (typeof input.before !== 'string' || !input.before)
    throw new AppError('invalid_input', 'Specify the text to replace.');
  if (input.before.length > MAX_EDIT_CHARS || input.before.includes('\r'))
    throw new AppError('invalid_input', 'Invalid target text.');
  if (
    typeof input.after !== 'string' ||
    input.after.length > MAX_EDIT_CHARS ||
    input.after.includes('\r')
  )
    throw new AppError('invalid_input', 'Invalid replacement text.');
  if (input.before === input.after)
    throw new AppError('invalid_input', 'That would change nothing.');

  const doc = new Y.Doc();
  for (const update of await loadUpdates(pool, store, fileId)) Y.applyUpdate(doc, update);
  const text = doc.getText(TEXT);
  const whole = text.toString();
  const at = whole.indexOf(input.before);
  if (at < 0) throw new AppError('conflict', 'Those words are no longer in the file.');
  if (whole.indexOf(input.before, at + 1) >= 0)
    throw new AppError(
      'conflict',
      'Those words appear more than once in the file, so the edit target is ambiguous.',
    );

  const rel = (index: number, side: number) =>
    Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, index, side));
  const proposalId = await propose(pool, store, userId, projectId, fileId, {
    from: rel(at, 0),
    to: rel(at + input.before.length, -1),
    replacement: input.after,
    reason: typeof input.reason === 'string' ? input.reason.slice(0, 1000) : '',
  });
  const modelName =
    typeof input.model === 'string' && input.model.trim()
      ? input.model.trim().slice(0, 100)
      : 'assistant';
  await pool.query("update proposals set origin = 'critique', made_by = $2 where id = $1", [
    proposalId,
    `${modelName} with ${CLAIM_RULES}`,
  ]);
  return { id: proposalId };
}
