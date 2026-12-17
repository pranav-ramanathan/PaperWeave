import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { expect, test } from 'vitest';
import * as Y from 'yjs';
import {
  type AskAssistant,
  askAssistant,
  MAX_ACTIVE_CONTEXT,
  MAX_HISTORY_TURNS,
  MAX_PROMPT,
  proposeAssistantEdit,
} from './assistant.ts';
import { type BlobStore, sha256 } from './blobs.ts';
import { CLAIM_RULES } from './claims.ts';
import type { Role } from './authz.ts';
import { loadUpdates, TEXT } from './sync.ts';

const P_ID = '11111111-1111-4111-8111-111111111111';
const F_MAIN = '22222222-2222-4222-8222-222222222222';
const F_SEC = '33333333-3333-4333-8333-333333333333';
const F_BIB = '44444444-4444-4444-8444-444444444444';
const U_OWNER = '55555555-5555-4555-8555-555555555555';
const U_REVIEWER = '66666666-6666-4666-8666-666666666666';
const U_VIEWER = '77777777-7777-4777-8777-777777777777';
const U_OUTSIDER = '88888888-8888-4888-8888-888888888888';

type FileRow = {
  id: string;
  project_id: string;
  path: string;
  digest: string;
  eol: string | null;
  bom: boolean;
  head_seq: number;
};

type ProposalRow = {
  id: string;
  project_id: string;
  file_id: string;
  author: string;
  anchor_from: Buffer;
  anchor_to: Buffer;
  expected: string;
  replacement: string;
  reason: string;
  origin: string;
  made_by: string | null;
};

function memoryStore(): BlobStore {
  const blobs = new Map<string, Uint8Array>();
  return {
    async put(bytes) {
      const d = sha256(bytes);
      blobs.set(d, bytes);
      return d;
    },
    async get(digest) {
      return blobs.get(digest) ?? null;
    },
    async size(digest) {
      return blobs.get(digest)?.length ?? null;
    },
    async link() {
      throw new Error('not implemented');
    },
    async uploadUrl() {
      throw new Error('not implemented');
    },
    async uploadSize() {
      return null;
    },
    async uploadRead() {
      throw new Error('not implemented');
    },
    async uploadDrop() {},
    async uploadSweep() {
      return 0;
    },
  };
}

function makeEnv(opts?: {
  modelProcessing?: boolean;
  glossary?: string[];
  files?: { id: string; path: string; text: string; root?: boolean }[];
}) {
  const store = memoryStore();
  const members = new Map<string, Role>([
    [U_OWNER, 'owner'],
    [U_REVIEWER, 'reviewer'],
    [U_VIEWER, 'viewer'],
  ]);
  const project = {
    id: P_ID,
    model_processing: opts?.modelProcessing ?? true,
    glossary: opts?.glossary ?? ['PaperWeave'],
    root_file_id: opts?.files?.find((f) => f.root)?.id ?? F_MAIN,
  };
  const files: FileRow[] = [];
  const updates = new Map<string, { seq: number; update: Uint8Array }[]>();
  const modelRequests: { project_id: string; user_id: string; created_at: Date }[] = [];
  const proposals: ProposalRow[] = [];

  const seed = async (list: { id: string; path: string; text: string; root?: boolean }[]) => {
    for (const f of list) {
      const bytes = Buffer.from(f.text, 'utf8');
      const digest = await store.put(bytes);
      files.push({
        id: f.id,
        project_id: P_ID,
        path: f.path,
        digest,
        eol: 'lf',
        bom: false,
        head_seq: 0,
      });
    }
  };

  const query = async (
    sql: string,
    params: unknown[] = [],
  ): Promise<{ rows: unknown[]; rowCount: number }> => {
    const q = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    if (q.startsWith('begin') || q === 'commit' || q === 'rollback') {
      return { rows: [], rowCount: 0 };
    }
    if (q.includes('from project_members')) {
      const [pid, uid] = params as [string, string];
      const role = pid === project.id ? members.get(uid) : undefined;
      return { rows: role ? [{ role }] : [], rowCount: role ? 1 : 0 };
    }
    if (q.startsWith('select model_processing, glossary from projects')) {
      const [pid] = params as [string];
      return {
        rows:
          pid === project.id
            ? [{ model_processing: project.model_processing, glossary: project.glossary }]
            : [],
        rowCount: pid === project.id ? 1 : 0,
      };
    }
    if (q.startsWith('select f.id, f.path, f.digest')) {
      const [pid, pattern] = params as [string, string];
      const re = new RegExp(pattern, 'i');
      const rows = files
        .filter((f) => f.project_id === pid && f.eol !== null && re.test(f.path))
        .sort((a, b) => a.path.localeCompare(b.path))
        .map((f) => ({ ...f, root: f.id === project.root_file_id }));
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('select id, path from files where id = $1')) {
      const [fid, pid] = params as [string, string];
      const found = files.find((f) => f.id === fid && f.project_id === pid && f.eol !== null);
      return { rows: found ? [{ id: found.id, path: found.path }] : [], rowCount: found ? 1 : 0 };
    }
    if (q.startsWith('select 1 from files where id = $1')) {
      const [fid, pid] = params as [string, string];
      const found = files.find((f) => f.id === fid && f.project_id === pid && f.eol !== null);
      return { rows: found ? [{ '?column?': 1 }] : [], rowCount: found ? 1 : 0 };
    }
    if (q.startsWith('select digest, eol, head_seq from files where id = $1')) {
      const [fid] = params as [string];
      const found = files.find((f) => f.id === fid);
      return {
        rows: found ? [{ digest: found.digest, eol: found.eol, head_seq: found.head_seq }] : [],
        rowCount: found ? 1 : 0,
      };
    }
    if (q.startsWith('update files set head_seq = 1')) {
      const [fid] = params as [string];
      const found = files.find((f) => f.id === fid);
      if (found) found.head_seq = 1;
      return { rows: [], rowCount: found ? 1 : 0 };
    }
    if (q.startsWith('select update from file_updates')) {
      const [fid] = params as [string];
      const rows = (updates.get(fid) ?? []).map((u) => ({ update: Buffer.from(u.update) }));
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('select file_id, update from file_updates')) {
      const [ids] = params as [string[]];
      const rows = ids.flatMap((fid) =>
        (updates.get(fid) ?? []).map((u) => ({ file_id: fid, update: Buffer.from(u.update) })),
      );
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('insert into file_updates')) {
      const [fid, buf] = params as [string, Buffer];
      const list = updates.get(fid) ?? [];
      list.push({ seq: 1, update: new Uint8Array(buf) });
      updates.set(fid, list);
      return { rows: [], rowCount: 1 };
    }
    if (q.includes('from model_credentials') || q.includes('for no key update of u, p'))
      return { rows: [], rowCount: 0 };
    if (q.includes('from model_requests')) {
      const [pid] = params as [string];
      const n = modelRequests.filter((r) => r.project_id === pid).length;
      const mine = modelRequests.filter((r) => r.user_id === params[1]).length;
      return { rows: [{ paper: n, mine }], rowCount: 1 };
    }
    if (q.startsWith('insert into model_requests')) {
      const [pid, uid] = params as [string, string];
      modelRequests.push({ project_id: pid, user_id: uid, created_at: new Date() });
      return { rows: [{ id: String(modelRequests.length) }], rowCount: 1 };
    }
    if (q.includes('from thread_comments')) {
      return { rows: [{ mine: proposals.length, paper: proposals.length }], rowCount: 1 };
    }
    if (q.startsWith('insert into proposals')) {
      const [pid, fid, author, from, to, expected, replacement, reason] = params as [
        string,
        string,
        string,
        Buffer,
        Buffer,
        string,
        string,
        string,
      ];
      const row: ProposalRow = {
        id: randomUUID(),
        project_id: pid,
        file_id: fid,
        author,
        anchor_from: from,
        anchor_to: to,
        expected,
        replacement,
        reason,
        origin: 'person',
        made_by: null,
      };
      proposals.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (q.startsWith("update proposals set origin = 'critique'")) {
      const [pid, madeBy] = params as [string, string];
      const p = proposals.find((r) => r.id === pid);
      if (p) {
        p.origin = 'critique';
        p.made_by = madeBy;
      }
      return { rows: [], rowCount: p ? 1 : 0 };
    }
    throw new Error(`Unhandled fake SQL query: ${sql}`);
  };

  const client = {
    query,
    on: () => client,
    removeListener: () => client,
    release: () => {},
  };
  const pool = {
    query,
    connect: async () => client,
  } as unknown as pg.Pool;

  return { pool, store, project, proposals, modelRequests, seed };
}

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string; message?: string }) => e.code ?? `unexpected:${e.message}`,
  );

const DEFAULT_MAIN = `\\documentclass{article}
\\begin{document}
\\section{Introduction}
% \\section{Ignored Comment Heading}
Latency stays below 40~ms across 95\\% of trials~\\cite{shapiro2011}. We think this approach scales cleanly.
\\input{methods}
\\end{document}
`;

const DEFAULT_METHODS = `\\section{Methods}
\\subsection{Protocol}
Each node persists edits asynchronously.
`;

const DEFAULT_BIB = `@article{shapiro2011,
  author = {Marc Shapiro and Nuno Pregui{\\c c}a},
  title = {Conflict-Free Replicated Data Types},
  year = {2011}
}
`;

test('enforces opt-in model_processing gate, role authz, and MODEL_PROVIDER check', async () => {
  const envOff = makeEnv({ modelProcessing: false });
  await envOff.seed([{ id: F_MAIN, path: 'main.tex', text: DEFAULT_MAIN, root: true }]);

  let called = 0;
  const ask: AskAssistant = async () => {
    called++;
    return { reply: 'ok', edits: [], model: 'test-model' };
  };

  // Owner, reviewer blocked when model_processing is false; viewer blocked by authz; outsider gets not_found.
  expect(
    await code(askAssistant(envOff.pool, envOff.store, U_OWNER, P_ID, { prompt: 'Help' }, { ask })),
  ).toBe('permission_denied');
  expect(
    await code(
      askAssistant(envOff.pool, envOff.store, U_REVIEWER, P_ID, { prompt: 'Help' }, { ask }),
    ),
  ).toBe('permission_denied');
  expect(
    await code(
      askAssistant(envOff.pool, envOff.store, U_VIEWER, P_ID, { prompt: 'Help' }, { ask }),
    ),
  ).toBe('permission_denied');
  expect(
    await code(
      askAssistant(envOff.pool, envOff.store, U_OUTSIDER, P_ID, { prompt: 'Help' }, { ask }),
    ),
  ).toBe('not_found');
  expect(called).toBe(0);

  // Enabled, but no MODEL_PROVIDER='anthropic' and no opts.ask -> unavailable.
  const envOn = makeEnv({ modelProcessing: true });
  await envOn.seed([{ id: F_MAIN, path: 'main.tex', text: DEFAULT_MAIN, root: true }]);
  const prev = process.env.MODEL_PROVIDER;
  delete process.env.MODEL_PROVIDER;
  try {
    expect(
      await code(
        askAssistant(envOn.pool, envOn.store, U_OWNER, P_ID, { prompt: 'Help' }, { provider: '' }),
      ),
    ).toBe('unavailable');
    expect(
      await code(askAssistant(envOn.pool, envOn.store, U_OWNER, P_ID, { prompt: 'Help' })),
    ).toBe('unavailable');
  } finally {
    if (prev !== undefined) process.env.MODEL_PROVIDER = prev;
  }
  expect(envOn.modelRequests).toHaveLength(0);
});

test('validates prompt and enforces hourly rate limit on model_requests before calling model', async () => {
  const env = makeEnv({ modelProcessing: true });
  await env.seed([{ id: F_MAIN, path: 'main.tex', text: DEFAULT_MAIN, root: true }]);
  let calls = 0;
  const ask: AskAssistant = async () => {
    calls++;
    return { reply: 'Done', edits: [], model: 'test-model' };
  };

  expect(
    await code(askAssistant(env.pool, env.store, U_OWNER, P_ID, { prompt: '   ' }, { ask })),
  ).toBe('invalid_input');
  expect(
    await code(
      askAssistant(
        env.pool,
        env.store,
        U_OWNER,
        P_ID,
        { prompt: 'a'.repeat(MAX_PROMPT + 1) },
        { ask },
      ),
    ),
  ).toBe('invalid_input');
  expect(calls).toBe(0);

  expect(
    await code(
      askAssistant(env.pool, env.store, U_OWNER, P_ID, { prompt: 'First' }, { ask, perHour: 2 }),
    ),
  ).toBe('ok');
  // Failed model call still counts against hourly limit.
  const failingAsk: AskAssistant = async () => {
    calls++;
    throw new Error('upstream failure');
  };
  await expect(
    askAssistant(
      env.pool,
      env.store,
      U_OWNER,
      P_ID,
      { prompt: 'Second' },
      { ask: failingAsk, perHour: 2 },
    ),
  ).rejects.toThrow('upstream failure');
  expect(
    await code(
      askAssistant(env.pool, env.store, U_OWNER, P_ID, { prompt: 'Third' }, { ask, perHour: 2 }),
    ),
  ).toBe('conflict');
  expect(calls).toBe(2);
  expect(env.modelRequests).toHaveLength(2);
});

test('assembles bounded context (active file, outline, bib, glossary, diagnostic, history) and respects includeContext', async () => {
  const hugeBody = Array.from(
    { length: 120 },
    (_, i) => `\\section{Section ${i}}\n${'Word '.repeat(60)}\n`,
  ).join('');
  const hugeBib = Array.from(
    { length: 120 },
    (_, i) => `@article{key${i}, author={Author ${i}}, title={Title ${i}}, year={202${i % 5}}}\n`,
  ).join('');
  const hugeGlossary = Array.from({ length: 120 }, (_, i) => `TermLongName${i}`);

  const env = makeEnv({ modelProcessing: true, glossary: hugeGlossary });
  await env.seed([
    { id: F_MAIN, path: 'main.tex', text: hugeBody, root: true },
    { id: F_SEC, path: 'methods.tex', text: DEFAULT_METHODS },
    { id: F_BIB, path: 'refs.bib', text: hugeBib },
  ]);

  let captured: Parameters<AskAssistant>[0] | undefined;
  const ask: AskAssistant = async (req) => {
    captured = req;
    return { reply: 'Checked', edits: [], model: 'test-model' };
  };

  const history = Array.from({ length: 12 }, (_, i) => ({
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: `Turn ${i}: ${'x'.repeat(2500)}`,
  }));

  await askAssistant(
    env.pool,
    env.store,
    U_OWNER,
    P_ID,
    {
      prompt: 'Fix the error',
      fileId: F_MAIN,
      includeContext: true,
      diagnostic: {
        severity: 'error',
        message: 'Undefined control sequence',
        file: 'main.tex',
        line: 4,
      },
      history,
    },
    { ask },
  );

  expect(captured).toBeDefined();
  // History capped to MAX_HISTORY_TURNS + 1 current user turn.
  expect(captured!.messages).toHaveLength(MAX_HISTORY_TURNS + 1);
  expect(captured!.messages[0].content).toContain('Turn 4:');
  expect(captured!.messages[0].content.length).toBeLessThanOrEqual(2000);

  const userMsg = captured!.messages.at(-1)!.content;
  expect(userMsg).toContain('Build error (main.tex:4):\nUndefined control sequence');
  expect(userMsg).toContain('Paper outline:');
  expect(userMsg).toContain('Bibliography entries:');
  expect(userMsg).toContain("Paper's own terms:");
  expect(userMsg).toContain('...[truncated]');
  // Active file code block + outline + bib + glossary are bounded well below raw size (~40k+).
  expect(userMsg.length).toBeLessThan(18_000);

  // When includeContext is false, outline, bibliography, and glossary are omitted.
  await askAssistant(
    env.pool,
    env.store,
    U_OWNER,
    P_ID,
    { prompt: 'Only active file', fileId: F_SEC, includeContext: false },
    { ask },
  );
  const minimalMsg = captured!.messages.at(-1)!.content;
  expect(minimalMsg).toContain('Active file: methods.tex');
  expect(minimalMsg).not.toContain('Paper outline:');
  expect(minimalMsg).not.toContain('Bibliography entries:');
  expect(minimalMsg).not.toContain("Paper's own terms:");
});

test('extracts Yjs selection window bounded to MAX_ACTIVE_CONTEXT and ignores comment headings', async () => {
  const env = makeEnv({ modelProcessing: true });
  const padding = 'Filler prose. '.repeat(900);
  const target = 'Target sentence with 40~ms latency.';
  const fullText = `\\section{Real Heading}\n% \\section{Comment Heading}\n${padding}${target}${padding}`;
  await env.seed([{ id: F_MAIN, path: 'main.tex', text: fullText, root: true }]);

  const doc = new Y.Doc();
  for (const u of await loadUpdates(env.pool, env.store, F_MAIN)) Y.applyUpdate(doc, u);
  const text = doc.getText(TEXT);
  const at = fullText.indexOf(target);
  const from = Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, at, 0));
  const to = Y.encodeRelativePosition(
    Y.createRelativePositionFromTypeIndex(text, at + target.length, -1),
  );

  let userMsg = '';
  const ask: AskAssistant = async (req) => {
    userMsg = req.messages.at(-1)!.content;
    return { reply: 'ok', edits: [], model: 'test-model' };
  };

  await askAssistant(
    env.pool,
    env.store,
    U_OWNER,
    P_ID,
    { prompt: 'Check selection', fileId: F_MAIN, from, to },
    { ask },
  );
  expect(userMsg).toContain('Selected passage');
  expect(userMsg).toContain(target);
  expect(userMsg).toContain('- Real Heading (main.tex:1)');
  expect(userMsg).not.toContain('Comment Heading');
  const activeOnly = userMsg.split('Paper files:')[0];
  expect(activeOnly.length).toBeLessThanOrEqual(MAX_ACTIVE_CONTEXT + 500);
});

test('validates edits against live text, attaches CLAIM_RULES flags, and never mutates source files', async () => {
  const env = makeEnv({ modelProcessing: true });
  await env.seed([
    { id: F_MAIN, path: 'main.tex', text: DEFAULT_MAIN, root: true },
    { id: F_SEC, path: 'methods.tex', text: DEFAULT_METHODS },
    { id: F_BIB, path: 'refs.bib', text: DEFAULT_BIB },
  ]);

  const ask: AskAssistant = async () => ({
    reply: 'Here are two suggestions.',
    edits: [
      // Claim-changing edit (number, percent, citation)
      {
        fileId: F_MAIN,
        path: 'main.tex',
        before: 'Latency stays below 40~ms across 95\\% of trials~\\cite{shapiro2011}.',
        after: 'Latency stays below 25~ms across 99\\% of trials~\\cite{other2024}.',
        reason: 'Tighter numbers.',
      },
      // Pure rewording (no claim flags)
      {
        fileId: F_MAIN,
        path: 'main.tex',
        before: 'We think this approach scales cleanly.',
        after: 'We think this design scales cleanly.',
        reason: 'Clearer phrasing.',
      },
      // Invalid: not in file
      {
        fileId: F_MAIN,
        path: 'main.tex',
        before: 'Nonexistent sentence.',
        after: 'Something else.',
        reason: 'Bad quote.',
      },
      // Invalid: no-op
      {
        fileId: F_SEC,
        path: 'methods.tex',
        before: 'Each node persists edits asynchronously.',
        after: 'Each node persists edits asynchronously.',
        reason: 'No change.',
      },
      // Invalid: contains \r
      {
        fileId: F_SEC,
        path: 'methods.tex',
        before: 'Each node persists edits asynchronously.',
        after: 'Each node persists edits.\r\n',
        reason: 'CRLF.',
      },
      // Invalid: ambiguous occurrence
      {
        fileId: F_MAIN,
        path: 'main.tex',
        before: 'a',
        after: 'b',
        reason: 'Ambiguous.',
      },
    ],
    model: 'claude-test',
  });

  const res = await askAssistant(
    env.pool,
    env.store,
    U_OWNER,
    P_ID,
    { prompt: 'Review claims' },
    { ask },
  );
  expect(res.model).toBe('claude-test');
  expect(res.edits).toHaveLength(2);
  expect(res.edits[0].flags).toEqual(
    expect.arrayContaining([
      'The numbers differ: 40, 95 → 25, 99.',
      'What it cites or refers to differs: cite:shapiro2011 → cite:other2024.',
    ]),
  );
  expect(res.edits[1].flags).toEqual([]);

  // Source file in store remains untouched.
  const rawBlob = await env.store.get(sha256(Buffer.from(DEFAULT_MAIN, 'utf8')));
  expect(Buffer.from(rawBlob!).toString('utf8')).toBe(DEFAULT_MAIN);
});

test('proposeAssistantEdit encodes Yjs anchors and stamps origin and made_by without mutating source', async () => {
  const env = makeEnv({ modelProcessing: true });
  await env.seed([{ id: F_MAIN, path: 'main.tex', text: DEFAULT_MAIN, root: true }]);

  const { id } = await proposeAssistantEdit(env.pool, env.store, U_REVIEWER, P_ID, {
    fileId: F_MAIN,
    before: 'We think this approach scales cleanly.',
    after: 'We expect this approach to scale cleanly.',
    reason: 'Clearer phrasing.',
    model: 'claude-test',
  });

  expect(id).toBeTruthy();
  expect(env.proposals).toHaveLength(1);
  expect(env.proposals[0]).toMatchObject({
    id,
    file_id: F_MAIN,
    author: U_REVIEWER,
    expected: 'We think this approach scales cleanly.',
    replacement: 'We expect this approach to scale cleanly.',
    reason: 'Clearer phrasing.',
    origin: 'critique',
    made_by: `claude-test with ${CLAIM_RULES}`,
  });

  // Viewer cannot propose; missing text throws conflict.
  await expect(
    code(
      proposeAssistantEdit(env.pool, env.store, U_VIEWER, P_ID, {
        fileId: F_MAIN,
        before: 'We think this approach scales cleanly.',
        after: 'x',
        reason: 'y',
      }),
    ),
  ).resolves.toBe('permission_denied');

  await expect(
    code(
      proposeAssistantEdit(env.pool, env.store, U_OWNER, P_ID, {
        fileId: F_MAIN,
        before: 'Missing text',
        after: 'x',
        reason: 'y',
      }),
    ),
  ).resolves.toBe('conflict');
});
