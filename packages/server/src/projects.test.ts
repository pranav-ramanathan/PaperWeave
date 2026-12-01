import { expect, test, vi } from 'vitest';
import type { Db } from './db.ts';
import { type ListedProject, listProjects } from './projects.ts';

function mockDb(rows: Record<string, unknown>[] = []) {
  const query = vi.fn().mockResolvedValue({ rows });
  return { db: { query } as unknown as Db, query };
}

test('listProjects queries owned and shared projects with enriched metadata and updatedAt DESC ordering', async () => {
  const { db, query } = mockDb([]);
  const result = await listProjects(db, 'user-123');
  expect(result).toEqual([]);
  expect(query).toHaveBeenCalledTimes(1);

  const [sql, params] = query.mock.calls[0] as [string, unknown[]];
  const normalizedSql = sql.replace(/\s+/g, ' ').trim();
  expect(params).toEqual(['user-123']);

  // Existing columns & filters preserved
  expect(normalizedSql).toContain('p.id, p.name, m.role');
  expect(normalizedSql).toContain('as threads');
  expect(normalizedSql).toContain('as proposals');
  expect(normalizedSql).toContain('where m.user_id = $1 and p.parent_id is null');

  // Enriched metadata columns
  expect(normalizedSql).toMatch(
    /project_members\s+om\s+on\s+om\.project_id\s*=\s*p\.id\s+and\s+om\.role\s*=\s*'owner'/i,
  );
  expect(normalizedSql).toMatch(/join\s+"user"\s+\w+\s+on\s+\w+\.id\s*=\s*om\.user_id/i);
  expect(normalizedSql).toContain('as "ownerEmail"');

  expect(normalizedSql).toMatch(
    /greatest\(\s*p\.created_at,.*all_files.*file_updates.*revisions.*\)\s*as\s*"updatedAt"/i,
  );
  expect(normalizedSql).toMatch(
    /coalesce\(\s*p\.root_file_id,\s*\(select f\.id from files f where f\.project_id = p\.id and f\.eol is not null order by \(f\.path ~\* '\\\.\(tex\|ltx\)\$'\) desc, f\.path limit 1\)\s*\)\s*as\s*"rootFileId"/i,
  );
  expect(normalizedSql).toContain(
    '(select count(*)::int from files f where f.project_id = p.id) as "fileCount"',
  );

  // Default ordering
  expect(normalizedSql).toMatch(/order by "updatedAt" desc, p\.created_at desc$/i);
});

test('listProjects returns owned and shared projects with normalized ISO updatedAt, rootFileId, ownerEmail, and fileCount', async () => {
  const ownedUpdated = new Date('2026-11-30T14:22:05.123Z');
  const sharedUpdated = '2026-11-29 18:00:00+02:00';
  const emptyUpdated = new Date('2026-11-28T09:15:00.000Z');

  const { db } = mockDb([
    {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Owned Paper',
      role: 'owner',
      threads: 2,
      proposals: 1,
      ownerEmail: 'me@example.org',
      updatedAt: ownedUpdated,
      rootFileId: 'aaaa1111-1111-4111-8111-111111111111',
      fileCount: 4,
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Shared Paper (fallback root)',
      role: 'editor',
      threads: 0,
      proposals: 3,
      ownerEmail: 'advisor@example.org',
      updatedAt: sharedUpdated,
      rootFileId: 'bbbb2222-2222-4222-8222-222222222222',
      fileCount: 2,
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
      name: 'Empty Paper',
      role: 'reviewer',
      threads: 0,
      proposals: 0,
      ownerEmail: 'colleague@example.org',
      updatedAt: emptyUpdated,
      rootFileId: null,
      fileCount: 0,
    },
  ]);

  const projects: ListedProject[] = await listProjects(db, 'user-1');

  expect(projects).toEqual([
    {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Owned Paper',
      role: 'owner',
      threads: 2,
      proposals: 1,
      ownerEmail: 'me@example.org',
      updatedAt: '2026-11-30T14:22:05.123Z',
      rootFileId: 'aaaa1111-1111-4111-8111-111111111111',
      fileCount: 4,
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Shared Paper (fallback root)',
      role: 'editor',
      threads: 0,
      proposals: 3,
      ownerEmail: 'advisor@example.org',
      updatedAt: '2026-11-29T16:00:00.000Z',
      rootFileId: 'bbbb2222-2222-4222-8222-222222222222',
      fileCount: 2,
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
      name: 'Empty Paper',
      role: 'reviewer',
      threads: 0,
      proposals: 0,
      ownerEmail: 'colleague@example.org',
      updatedAt: '2026-11-28T09:15:00.000Z',
      rootFileId: null,
      fileCount: 0,
    },
  ]);
});

test('listProjects coerces undefined rootFileId to null and preserves row order', async () => {
  const { db } = mockDb([
    {
      id: '44444444-4444-4444-8444-444444444444',
      name: 'Binary Only Paper',
      role: 'viewer',
      threads: 0,
      proposals: 0,
      ownerEmail: 'owner@example.org',
      updatedAt: '2026-11-30T10:00:00Z',
      rootFileId: undefined,
      fileCount: 1,
    },
    {
      id: '55555555-5555-4555-8555-555555555555',
      name: 'Older Paper',
      role: 'owner',
      threads: 1,
      proposals: 0,
      ownerEmail: 'viewer-turned-owner@example.org',
      updatedAt: '2026-11-20T10:00:00Z',
      rootFileId: 'cccc5555-5555-4555-8555-555555555555',
      fileCount: 3,
    },
  ]);

  const projects = await listProjects(db, 'user-2');
  expect(projects.map((p) => p.id)).toEqual([
    '44444444-4444-4444-8444-444444444444',
    '55555555-5555-4555-8555-555555555555',
  ]);
  expect(projects[0].rootFileId).toBeNull();
  expect(projects[0].fileCount).toBe(1);
  expect(projects[0].updatedAt).toBe('2026-11-30T10:00:00.000Z');
  expect(projects[1].rootFileId).toBe('cccc5555-5555-4555-8555-555555555555');
});
