// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
import type { EditMap } from '@paperweave/latex';
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, expect, test } from 'vitest';
import * as Y from 'yjs';
import { readZip, writeZip } from './archive.ts';
import { blobStore } from './blobs.ts';
import { exportZip, importZip, listFiles } from './import.ts';
import { editPiece, pieceAt } from './pieces.ts';
import { acceptInvitation, invite } from './projects.ts';
import { cutRevision } from './revisions.ts';
import { editFile, loadUpdates, TEXT } from './sync.ts';
import { TEST_ENV, testDb } from './testing.ts';

const store = blobStore(TEST_ENV);
const PIECE = '$E = mc^2$';
const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  'Intro line.',
  '',
  `The energy is ${PIECE} here.`,
  '',
  'End line.',
  '\\end{document}',
  '',
].join('\n');
const FROM = MAIN.indexOf(PIECE);
const TO = FROM + PIECE.length;
const VIEW: [number, number, number, number] = [0, 0, 612, 792];
/** A click on the formula, in the viewer's top-left, y-down space at scale 1. */
const ON = { x: 120, y: 792 - 703 };

/** One page, one inline formula from (100, 700) to (140, 700), one text item under it. */
const MAP: EditMap = {
  v: 1,
  marks: [
    {
      id: 1,
      kind: 'math',
      page: 1,
      box: { x0: 100, y0: 700, x1: 140, y1: 700 },
      multiline: false,
      start: { page: 1, x: 100, y: 700 },
      end: { page: 1, x: 140, y: 700 },
      thepage: '1',
      dupes: 0,
      file: 'main.tex',
      from: FROM,
      to: TO,
    },
  ],
  pages: {
    '1': {
      view: VIEW,
      items: [{ str: 'E = mc2', transform: [10, 0, 0, 10, 100, 700], width: 40, height: 10 }],
    },
  },
};

let t: Awaited<ReturnType<typeof testDb>>;
let owner: { id: string };
let viewer: { id: string; email: string };
let reviewer: { id: string; email: string };

beforeAll(async () => {
  t = await testDb();
  owner = await t.signIn('owner@example.org');
  viewer = await t.signIn('viewer@example.org');
  reviewer = await t.signIn('reviewer@example.org');
});
afterAll(() => t.close());

/** A paper with main.tex, a viewer and a reviewer, and a built revision of it. */
async function paper(
  state: 'ready' | 'failed' | 'skipped' | null = 'ready',
  bytes: Buffer = Buffer.from(MAIN),
  map: EditMap = MAP,
) {
  const zip = await writeZip([{ path: 'main.tex', bytes }]);
  const [project] = await importZip(t.pool, store, owner.id, zip, 'Pieces');
  for (const [who, role] of [
    [viewer, 'viewer'],
    [reviewer, 'reviewer'],
  ] as const) {
    const { token } = await invite(t.pool, owner.id, project.id, who.email, role);
    await acceptInvitation(t.pool, who.id, token);
  }
  const main = (await listFiles(t.pool, owner.id, project.id)).find(
    (f) => f.path === 'main.tex',
  )!.id;
  const revision = (await cutRevision(t.pool, store, owner.id, project.id)).id;
  const build = (
    await t.pool.query(
      `insert into builds (project_id, requested_by, revision_id, status, finished_at, pdf_digest,
         edit_map_state, edit_map_digest)
       values ($1, $2, $3, 'succeeded', now(), $4, $5, $6) returning id`,
      [
        project.id,
        owner.id,
        revision,
        await store.put(Buffer.from('%PDF-1.5 stand-in')),
        state,
        state === 'ready' ? await store.put(gzipSync(JSON.stringify(map))) : null,
      ],
    )
  ).rows[0].id as string;
  return { id: project.id, main, build };
}
/** The file's text as a client that opens it now would have it. */
async function live(file: string) {
  const doc = new Y.Doc();
  for (const u of await loadUpdates(t.pool, store, file)) Y.applyUpdate(doc, u);
  return doc.getText(TEXT).toString();
}
const stored = async (project: string) =>
  Buffer.from(
    (await readZip(await exportZip(t.pool, store, owner.id, project))).entries.find(
      (e) => e.path === 'main.tex',
    )!.bytes,
  ).toString();
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e) => e.code ?? `unexpected: ${e.message}`,
  );
const replaceIn = (file: string, from: string, to: string) =>
  editFile(t.pool, store, file, owner.id, (text) => {
    const at = text.toString().indexOf(from);
    if (at < 0) throw new Error(`"${from}" is not in the text`);
    text.delete(at, from.length);
    text.insert(at, to);
  });

test('a map not made yet is a pending refusal; a failed or skipped one is a plain refusal', async () => {
  const waiting = await paper(null);
  expect(await pieceAt(t.pool, store, owner.id, waiting.id, waiting.build, 1, ON.x, ON.y)).toEqual({
    refused: true,
    why: 'This PDF is still being prepared for editing. Try again in a moment.',
    pending: true,
  });
  const failed = await paper('failed');
  expect(await pieceAt(t.pool, store, owner.id, failed.id, failed.build, 1, ON.x, ON.y)).toEqual({
    refused: true,
    why: 'Editing in the PDF is not available for this build.',
  });
  const skipped = await paper('skipped');
  expect(
    await pieceAt(t.pool, store, owner.id, skipped.id, skipped.build, 1, ON.x, ON.y),
  ).toMatchObject({ refused: true, why: expect.stringContaining('only for pdfLaTeX') });
});

test('a click on the formula gives its source; elsewhere, a refusal in plain words', async () => {
  const p = await paper();
  expect(await pieceAt(t.pool, store, owner.id, p.id, p.build, 1, ON.x, ON.y)).toEqual({
    fileId: p.main,
    path: 'main.tex',
    kind: 'math',
    from: FROM,
    to: TO,
    text: PIECE,
    canEdit: true,
    canPropose: false,
  });
  expect(await pieceAt(t.pool, store, viewer.id, p.id, p.build, 1, ON.x, ON.y)).toMatchObject({
    text: PIECE,
    canEdit: false,
    canPropose: false,
  });
  expect(await pieceAt(t.pool, store, reviewer.id, p.id, p.build, 1, ON.x, ON.y)).toMatchObject({
    text: PIECE,
    canEdit: false,
    canPropose: true,
  });
  // Nothing under the click.
  expect(await pieceAt(t.pool, store, owner.id, p.id, p.build, 1, 300, 300)).toEqual({
    refused: true,
    why: 'Click directly on a citation or a formula to edit it.',
    detail: 'no text under the click',
  });
  // A page the map does not have.
  expect(await pieceAt(t.pool, store, owner.id, p.id, p.build, 2, ON.x, ON.y)).toMatchObject({
    refused: true,
    why: expect.stringContaining('Double-click to go to the source'),
  });
  expect(await code(pieceAt(t.pool, store, owner.id, p.id, p.build, 0, ON.x, ON.y))).toBe(
    'invalid_input',
  );
  expect(await code(pieceAt(t.pool, store, owner.id, p.id, p.build, 1, NaN, ON.y))).toBe(
    'invalid_input',
  );
  const stranger = await t.signIn('stranger@example.org');
  expect(await code(pieceAt(t.pool, store, stranger.id, p.id, p.build, 1, ON.x, ON.y))).toBe(
    'not_found',
  );
});

test('the piece is carried past edits elsewhere, edited in place, and refused once changed', async () => {
  const p = await paper();
  await replaceIn(p.main, 'Intro line.', 'A much longer intro line.');
  const piece = await pieceAt(t.pool, store, owner.id, p.id, p.build, 1, ON.x, ON.y);
  if ('refused' in piece) throw new Error(piece.why);
  const before = await live(p.main);
  expect(piece.from).toBe(FROM + 'A much longer intro line.'.length - 'Intro line.'.length);
  expect(before.slice(piece.from, piece.to)).toBe(PIECE);

  // A viewer can neither edit nor propose; a reviewer cannot edit but can propose.
  const edit = {
    key: randomUUID(),
    page: 1,
    ...ON,
    expected: piece.text,
    replacement: '$E = mc^3$',
  };
  expect(await code(editPiece(t.pool, store, viewer.id, p.id, p.build, p.main, edit))).toBe(
    'permission_denied',
  );
  expect(
    await code(
      editPiece(t.pool, store, viewer.id, p.id, p.build, p.main, { ...edit, propose: true }),
    ),
  ).toBe('permission_denied');
  expect(await code(editPiece(t.pool, store, reviewer.id, p.id, p.build, p.main, edit))).toBe(
    'permission_denied',
  );
  const proposed = await editPiece(t.pool, store, reviewer.id, p.id, p.build, p.main, {
    ...edit,
    key: randomUUID(),
    propose: true,
    reason: 'Cubed.',
  });
  expect(proposed).toEqual({ result: 'proposed', id: expect.any(String) });
  const row = (
    await t.pool.query('select expected, replacement, reason from proposals where id = $1', [
      (proposed as { id: string }).id,
    ])
  ).rows[0];
  expect(row).toEqual({ expected: PIECE, replacement: '$E = mc^3$', reason: 'Cubed.' });
  // Proposing changed nothing.
  expect(await live(p.main)).toBe(before);

  const bytesBefore = await stored(p.id);
  expect(await editPiece(t.pool, store, owner.id, p.id, p.build, p.main, edit)).toEqual({
    result: 'applied',
  });
  const after = await live(p.main);
  expect(after).toBe(before.slice(0, piece.from) + '$E = mc^3$' + before.slice(piece.to));
  // The stored bytes too: everything outside [from, to) is what it was.
  const bytesAfter = await stored(p.id);
  expect(bytesAfter.slice(0, piece.from)).toBe(bytesBefore.slice(0, piece.from));
  expect(bytesAfter.slice(piece.from + '$E = mc^3$'.length)).toBe(bytesBefore.slice(piece.to));
  // The same edit again is a duplicate, not a second edit.
  expect(await editPiece(t.pool, store, owner.id, p.id, p.build, p.main, edit)).toEqual({
    result: 'duplicate',
  });

  // Stale: the stretch no longer says what was expected. Nothing is written.
  expect(
    await editPiece(t.pool, store, owner.id, p.id, p.build, p.main, {
      ...edit,
      key: randomUUID(),
    }),
  ).toEqual({ result: 'conflict' });
  expect(await live(p.main)).toBe(after);

  // The PDF still shows the old formula: the piece has changed since, so it is refused.
  expect(await pieceAt(t.pool, store, owner.id, p.id, p.build, 1, ON.x, ON.y)).toEqual({
    refused: true,
    why: 'This part has changed since the PDF was built. Rebuild to edit it.',
  });
});

test('an edit on the piece’s own line outside it also refuses it', async () => {
  const p = await paper();
  await replaceIn(p.main, ' here.', ' right here.');
  expect(await pieceAt(t.pool, store, owner.id, p.id, p.build, 1, ON.x, ON.y)).toEqual({
    refused: true,
    why: 'This part has changed since the PDF was built. Rebuild to edit it.',
  });
});

test('a file deleted since the build is refused', async () => {
  const p = await paper();
  await t.pool.query('delete from files where id = $1', [p.main]);
  expect(await pieceAt(t.pool, store, owner.id, p.id, p.build, 1, ON.x, ON.y)).toEqual({
    refused: true,
    why: 'That part of the PDF came from a file that is no longer in the paper.',
  });
});

test('an edit is refused when its place or its key is not valid; other text is a conflict', async () => {
  const p = await paper();
  const ok = {
    key: randomUUID(),
    page: 1,
    ...ON,
    expected: PIECE,
    replacement: '$x$',
  };
  for (const bad of [
    { ...ok, key: 'k' },
    { ...ok, page: 0 },
    { ...ok, x: NaN },
    { ...ok, y: '3' },
    { ...ok, replacement: 'a\r\nb' },
    { ...ok, propose: 'yes' },
    null,
  ])
    expect(await code(editPiece(t.pool, store, owner.id, p.id, p.build, p.main, bad))).toBe(
      'invalid_input',
    );
  // What the click reaches does not say what the person saw.
  expect(
    await editPiece(t.pool, store, owner.id, p.id, p.build, p.main, { ...ok, expected: 'other' }),
  ).toEqual({ result: 'conflict' });
  // A click on prose, or a piece of another file: the edit is not of what was shown.
  expect(
    await editPiece(t.pool, store, owner.id, p.id, p.build, p.main, {
      ...ok,
      key: randomUUID(),
      x: 300,
      y: 300,
    }),
  ).toEqual({ result: 'conflict' });
  expect(await live(p.main)).toBe(MAIN);
});

test('a copy of the piece’s line put above it between the click and Apply: a conflict', async () => {
  const p = await paper();
  const piece = await pieceAt(t.pool, store, owner.id, p.id, p.build, 1, ON.x, ON.y);
  if ('refused' in piece) throw new Error(piece.why);
  // Another editor inserts an identical copy of the line directly above: the offsets of the
  // click now read the same text, in the copy.
  const line = `The energy is ${PIECE} here.\n`;
  await editFile(t.pool, store, p.main, owner.id, (text) => text.insert(MAIN.indexOf(line), line));
  const before = await live(p.main);
  expect(before.slice(piece.from, piece.to)).toBe(PIECE);
  const edit = {
    key: randomUUID(),
    page: 1,
    ...ON,
    expected: piece.text,
    replacement: '$E = mc^3$',
  };
  expect(await editPiece(t.pool, store, owner.id, p.id, p.build, p.main, edit)).toEqual({
    result: 'conflict',
  });
  expect(await live(p.main)).toBe(before);
});

test('a file with a BOM, CRLF line ends and non-ASCII text before the piece', async () => {
  // Offsets are in the decoded text: no BOM, no carriage returns, UTF-16 code units.
  const lines = MAIN.replace('Intro line.', 'Intro é \u{1D538} line.').split('\n');
  const decoded = lines.join('\n');
  const from = decoded.indexOf(PIECE);
  const map: EditMap = {
    ...MAP,
    marks: [{ ...MAP.marks[0], from, to: from + PIECE.length }],
  };
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(lines.join('\r\n'))]);
  const p = await paper('ready', bytes, map);
  expect(await live(p.main)).toBe(decoded);
  const piece = await pieceAt(t.pool, store, owner.id, p.id, p.build, 1, ON.x, ON.y);
  expect(piece).toMatchObject({ from, to: from + PIECE.length, text: PIECE });

  const bytesBefore = await stored(p.id);
  expect(
    await editPiece(t.pool, store, owner.id, p.id, p.build, p.main, {
      key: randomUUID(),
      page: 1,
      ...ON,
      expected: PIECE,
      replacement: '$E = mc^3$',
    }),
  ).toEqual({ result: 'applied' });
  expect(await live(p.main)).toBe(
    decoded.slice(0, from) + '$E = mc^3$' + decoded.slice(from + PIECE.length),
  );
  // The stored bytes keep their BOM and CRLF; only the piece changed.
  const at = bytesBefore.indexOf(PIECE);
  expect(bytesBefore.startsWith('\uFEFF')).toBe(true);
  expect(await stored(p.id)).toBe(
    bytesBefore.slice(0, at) + '$E = mc^3$' + bytesBefore.slice(at + PIECE.length),
  );
});
