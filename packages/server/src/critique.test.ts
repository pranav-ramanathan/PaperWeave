import type pg from 'pg';
import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import type { BlobStore } from './blobs.ts';
import { CLAIM_RULES } from './claims.ts';
import { type Ask, MAX_INSTRUCTION, reviewPassage } from './critique.ts';
import { AppError } from './errors.ts';
import { listProposals } from './proposals.ts';
import { TEXT } from './sync.ts';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const FILE_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';

const PASSAGE =
  'Latency stays below 40~ms for most edits~\\cite{shapiro2011}. This proves that the protocol is fast. We think it scales.';
const MAIN = `\\documentclass{article}\n\\begin{document}\n${PASSAGE}\n\\end{document}\n`;

function encodeRange(source: string, slice: string) {
  const doc = new Y.Doc();
  const text = doc.getText(TEXT);
  text.insert(0, source);
  const start = source.indexOf(slice);
  if (start < 0) throw new Error(`Slice not found: ${slice}`);
  return {
    update: Y.encodeStateAsUpdate(doc),
    from: Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, start, 0)),
    to: Y.encodeRelativePosition(
      Y.createRelativePositionFromTypeIndex(text, start + slice.length, -1),
    ),
  };
}

type StoredProposal = {
  id: string;
  project_id: string;
  file_id: string;
  author: string;
  anchor_from: Buffer;
  anchor_to: Buffer;
  expected: string;
  replacement: string;
  reason: string;
  status: 'open' | 'accepted' | 'rejected' | 'dismissed';
  origin: 'person' | 'critique';
  made_by: string | null;
  evidence: string[];
  created_at: Date;
};

function createMockEnv(
  opts: { role?: string; modelProcessing?: boolean; glossary?: string[] } = {},
) {
  const { update, from, to } = encodeRange(MAIN, PASSAGE);
  const proposals: StoredProposal[] = [];
  const threads: { id: string; excerpt: string }[] = [];
  const comments: { threadId: string; body: string }[] = [];
  const modelRequests: { projectId: string; userId: string }[] = [];
  let seq = 0;
  const nextUuid = () => {
    seq++;
    return `44444444-4444-4444-8444-${String(seq).padStart(12, '0')}`;
  };

  const pool = {
    async connect() {
      return { query: pool.query, on() {}, removeListener() {}, release() {} };
    },
    async query(sql: string, params: unknown[] = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();
      if (normalized.startsWith('select role from project_members')) {
        return { rows: opts.role === null ? [] : [{ role: opts.role ?? 'editor' }], rowCount: 1 };
      }
      if (normalized.startsWith('select p.model_processing, p.glossary from projects')) {
        return {
          rows: [
            {
              model_processing: opts.modelProcessing ?? true,
              glossary: opts.glossary ?? ['Weavely'],
            },
          ],
          rowCount: 1,
        };
      }
      if (normalized.startsWith('select update from file_updates where file_id = $1')) {
        return { rows: [{ update: Buffer.from(update) }], rowCount: 1 };
      }
      if (normalized.startsWith('select id from files where project_id = $1 and eol is not null')) {
        return { rows: [{ id: FILE_ID }], rowCount: 1 };
      }
      if (normalized.startsWith('select file_id, update from file_updates')) {
        return { rows: [{ file_id: FILE_ID, update: Buffer.from(update) }], rowCount: 1 };
      }
      if (
        normalized.startsWith('begin') ||
        normalized === 'commit' ||
        normalized === 'rollback' ||
        normalized.includes('for no key update of u, p')
      )
        return { rows: [], rowCount: 0 };
      if (normalized.includes('from model_requests')) {
        return { rows: [{ paper: modelRequests.length, mine: modelRequests.length }], rowCount: 1 };
      }
      if (normalized.startsWith('insert into model_requests')) {
        modelRequests.push({ projectId: String(params[0]), userId: String(params[1]) });
        return { rows: [{ id: String(modelRequests.length) }], rowCount: 1 };
      }
      if (normalized.includes('as mine') && normalized.includes('as paper')) {
        return { rows: [{ mine: '0', paper: '0' }], rowCount: 1 };
      }
      if (normalized.startsWith('select 1 from files where id = $1')) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (normalized.startsWith('insert into proposals')) {
        const id = nextUuid();
        proposals.push({
          id,
          project_id: String(params[0]),
          file_id: String(params[1]),
          author: String(params[2]),
          anchor_from: params[3] as Buffer,
          anchor_to: params[4] as Buffer,
          expected: String(params[5]),
          replacement: String(params[6]),
          reason: String(params[7]),
          status: 'open',
          origin: 'person',
          made_by: null,
          evidence: [],
          created_at: new Date('2026-11-30T12:00:00Z'),
        });
        return { rows: [{ id }], rowCount: 1 };
      }
      if (normalized.startsWith("update proposals set origin = 'critique'")) {
        const target = proposals.find((p) => p.id === params[0]);
        if (target) {
          target.origin = 'critique';
          target.made_by = String(params[1]);
          target.evidence = JSON.parse(String(params[2]));
        }
        return { rows: [], rowCount: target ? 1 : 0 };
      }
      if (normalized.startsWith('select p.id, p.file_id, f.path, p.anchor_from')) {
        return {
          rows: proposals.map((p) => ({
            id: p.id,
            file_id: p.file_id,
            path: 'main.tex',
            anchor_from: p.anchor_from,
            anchor_to: p.anchor_to,
            expected: p.expected,
            replacement: p.replacement,
            reason: p.reason,
            status: p.status,
            author: p.author,
            created_at: p.created_at,
            decided_at: null,
            author_email: 'reviewer@example.org',
            origin: p.origin,
            made_by: p.made_by,
            evidence: p.evidence,
            decider_email: null,
          })),
          rowCount: proposals.length,
        };
      }
      if (normalized.startsWith('insert into threads')) {
        const id = nextUuid();
        threads.push({ id, excerpt: String(params[4]) });
        return { rows: [{ id }], rowCount: 1 };
      }
      if (normalized.startsWith('insert into thread_comments')) {
        comments.push({ threadId: String(params[0]), body: String(params[2]) });
        return { rows: [], rowCount: 1 };
      }
      if (normalized.startsWith('select email from "user"')) {
        return { rows: [], rowCount: 0 };
      }
      throw new Error(`Unexpected SQL in mock pool: ${sql}`);
    },
  } as unknown as pg.Pool;

  const store: BlobStore = {
    put: async () => {
      throw new Error('unexpected put');
    },
    get: async () => null,
    size: async () => null,
    link: async () => {
      throw new Error('unexpected link');
    },
    uploadUrl: async () => {
      throw new Error('unexpected uploadUrl');
    },
    uploadSize: async () => null,
    uploadRead: async () => {
      throw new Error('unexpected uploadRead');
    },
    uploadDrop: async () => {},
    uploadSweep: async () => 0,
  };

  return { pool, store, from, to, proposals, threads, comments, modelRequests };
}

describe('reviewPassage', () => {
  test('omits the instruction key when unprompted, null, or whitespace-only', async () => {
    const sent: Parameters<Ask>[0][] = [];
    const ask: Ask = async (request) => {
      sent.push(request);
      return { review: { suggestions: [], questions: [] }, model: 'test-model' };
    };

    for (const instruction of [undefined, null, '', '   \n\t  ']) {
      const env = createMockEnv();
      const res = await reviewPassage(
        env.pool,
        env.store,
        USER_ID,
        PROJECT_ID,
        FILE_ID,
        { from: env.from, to: env.to, ...(instruction !== undefined ? { instruction } : {}) },
        { ask },
      );
      expect(res).toEqual({ proposed: 0, asked: 0, left: 0 });
    }

    expect(sent).toHaveLength(4);
    for (const req of sent) {
      expect(req).toEqual({ passage: PASSAGE, glossary: ['Weavely'] });
      expect('instruction' in req).toBe(false);
    }
  });

  test('forwards trimmed custom instruction and caps it at MAX_INSTRUCTION (500 chars)', async () => {
    expect(MAX_INSTRUCTION).toBe(500);
    const sent: Parameters<Ask>[0][] = [];
    const ask: Ask = async (request) => {
      sent.push(request);
      return { review: { suggestions: [], questions: [] }, model: 'test-model' };
    };

    const env1 = createMockEnv();
    await reviewPassage(
      env1.pool,
      env1.store,
      USER_ID,
      PROJECT_ID,
      FILE_ID,
      { from: env1.from, to: env1.to, instruction: '  Tighten prose without changing claims.  ' },
      { ask },
    );

    const env2 = createMockEnv();
    const oversized = `  ${'x'.repeat(650)}  `;
    await reviewPassage(
      env2.pool,
      env2.store,
      USER_ID,
      PROJECT_ID,
      FILE_ID,
      { from: env2.from, to: env2.to, instruction: oversized },
      { ask },
    );

    expect(sent).toEqual([
      {
        passage: PASSAGE,
        glossary: ['Weavely'],
        instruction: 'Tighten prose without changing claims.',
      },
      {
        passage: PASSAGE,
        glossary: ['Weavely'],
        instruction: 'x'.repeat(500),
      },
    ]);
    expect(sent[1].instruction).toHaveLength(500);
  });

  test('rejects non-string instruction with invalid_input before calling ask', async () => {
    const sent: Parameters<Ask>[0][] = [];
    const ask: Ask = async (request) => {
      sent.push(request);
      return { review: { suggestions: [], questions: [] }, model: 'test-model' };
    };

    for (const bad of [42, true, { text: 'tighten' }, ['tighten']]) {
      const env = createMockEnv();
      let caught: unknown;
      try {
        await reviewPassage(
          env.pool,
          env.store,
          USER_ID,
          PROJECT_ID,
          FILE_ID,
          { from: env.from, to: env.to, instruction: bad },
          { ask },
        );
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AppError);
      expect((caught as AppError).code).toBe('invalid_input');
      expect(env.modelRequests).toEqual([]);
    }
    expect(sent).toEqual([]);
  });

  test('integrates CLAIM_RULES, origin critique, claim-change flags, and question threads', async () => {
    const env = createMockEnv({ role: 'reviewer' });
    const ask: Ask = async () => ({
      model: 'claude-test',
      review: {
        suggestions: [
          {
            before: 'This proves that the protocol is fast.',
            after: 'This demonstrates that the protocol is fast.',
            reason: 'Clearer phrasing.',
            evidence: ['shapiro2011'],
          },
          {
            before: 'below 40~ms for most edits',
            after: 'below 30~ms for all edits',
            reason: 'Tighter.',
            evidence: [],
          },
          {
            before: 'Nonexistent quote.',
            after: 'Something else.',
            reason: 'Ignored.',
            evidence: [],
          },
        ],
        questions: [
          {
            about: 'This proves that the protocol is fast.',
            question: 'Against which baseline?',
          },
        ],
      },
    });

    const result = await reviewPassage(
      env.pool,
      env.store,
      USER_ID,
      PROJECT_ID,
      FILE_ID,
      { from: env.from, to: env.to, instruction: 'Check clarity and precision.' },
      { ask },
    );

    expect(result).toEqual({ proposed: 2, asked: 1, left: 1 });
    expect(env.threads).toEqual([
      {
        id: expect.any(String),
        excerpt: 'This proves that the protocol is fast.',
      },
    ]);
    expect(env.comments[0].body).toBe('Question from the model review: Against which baseline?');

    const listed = await listProposals(env.pool, env.store, USER_ID, PROJECT_ID, FILE_ID);
    expect(listed).toHaveLength(2);
    expect(listed[0]).toMatchObject({
      expected: 'This proves that the protocol is fast.',
      replacement: 'This demonstrates that the protocol is fast.',
      origin: 'critique',
      madeBy: `claude-test with ${CLAIM_RULES}`,
      evidence: ['shapiro2011'],
      flags: [],
    });
    expect(listed[1]).toMatchObject({
      expected: 'below 40~ms for most edits',
      replacement: 'below 30~ms for all edits',
      origin: 'critique',
      madeBy: `claude-test with ${CLAIM_RULES}`,
    });
    expect(listed[1].flags).toEqual(
      expect.arrayContaining([
        'The numbers differ: 40 → 30.',
        'How much it covers may have changed: most → all.',
      ]),
    );
  });
});
