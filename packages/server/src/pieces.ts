// "Edit in the PDF": which piece of LaTeX a click on a build's PDF is on, and editing it.
//
// A background worker stores, for each build, an edit map (EditMap in @paperweave/latex): the
// marks of a second, marked build and the text items of the pages on which it lays out exactly as
// the plain PDF does. `pieceAt` answers a click from it with a \cite, an inline formula or a
// display formula, carried from the built revision to the file as it stands now; `editPiece`
// replaces that stretch, checking first that it still says what the person saw.
//
// The rule above all: never edit the wrong text. Whenever an answer is not certain it is a
// refusal, and the person can still double-click to go to the source.
import { decodeFile, type EditMap, lookup } from '@paperweave/latex';
import type pg from 'pg';
import * as Y from 'yjs';
import { gunzipSync } from 'node:zlib';
import { authorize, can } from './authz.ts';
import type { BlobStore } from './blobs.ts';
import { runCommand } from './commands.ts';
import type { Db } from './db.ts';
import { AppError } from './errors.ts';
import { id } from './projects.ts';
import { propose } from './proposals.ts';
import { currentBytes, loadUpdates, TEXT } from './sync.ts';
import { diffLinesFar } from './textdiff.ts';

export type PieceRefusal = {
  refused: true;
  /** For the person, in plain words. */
  why: string;
  /** The lookup's own reason, for whoever is debugging. */
  detail?: string;
  /** The map is not made yet: asking again in a moment may answer. */
  pending?: true;
};
export type Piece = {
  fileId: string;
  /** The file's path now. */
  path: string;
  kind: 'cite' | 'math' | 'display';
  /** The stretch in the file's text as it stands now (UTF-16 offsets). */
  from: number;
  to: number;
  /** What the stretch says: the same in the built revision and now. */
  text: string;
  /** The person may edit the file. */
  canEdit: boolean;
  /** The person may not edit, but may propose an edit. */
  canPropose: boolean;
};

const refuse = (why: string, more: Partial<PieceRefusal> = {}): PieceRefusal => ({
  refused: true,
  why,
  ...more,
});
const UNAVAILABLE = 'Editing in the PDF is not available for this build.';
const ELSEWHERE = 'This page of the PDF cannot be edited here. Double-click to go to the source.';
const CHANGED = 'This part has changed since the PDF was built. Rebuild to edit it.';

/** A lookup's reason as a sentence for the person who clicked. */
function plain(detail: string): string {
  if (detail.startsWith('generated number'))
    return 'Numbers LaTeX makes itself, such as equation and section numbers, cannot be edited here. Double-click to go to the source.';
  if (detail.endsWith('is not edited in the PDF'))
    return 'Only citations and formulas can be edited in the PDF. Double-click to go to the source.';
  if (detail.includes('overlap'))
    return 'This place cannot be edited here. Double-click to go to the source.';
  return 'Click directly on a citation or a formula to edit it.';
}

/** Parsed edit maps, kept for the next few clicks on the same build. */
const maps = new Map<string, EditMap>();
async function mapOf(store: BlobStore, digest: string): Promise<EditMap | null> {
  const known = maps.get(digest);
  if (known) return known;
  const bytes = await store.get(digest);
  if (!bytes) return null;
  let map: EditMap;
  try {
    map = JSON.parse(gunzipSync(bytes).toString('utf8')) as EditMap;
  } catch {
    return null;
  }
  if (!map || map.v !== 1 || !Array.isArray(map.marks) || typeof map.pages !== 'object')
    return null;
  // shortcut: a handful of maps per process, the oldest dropped, as syncOf keeps SyncTeX files.
  if (maps.size >= 8) maps.delete(maps.keys().next().value!);
  maps.set(digest, map);
  return map;
}

/**
 * The editable piece of LaTeX under a click on a page of a build's PDF, as it stands in the file
 * now, or a refusal that says why not. `x` and `y` are in the page's own space at scale 1 with
 * the origin at its top-left corner and y downwards (pdf.js viewport at scale 1).
 */
export async function pieceAt(
  db: Db,
  store: BlobStore,
  userId: string,
  projectId: string,
  buildId: string,
  page: number,
  x: number,
  y: number,
): Promise<Piece | PieceRefusal> {
  const role = await authorize(db, userId, id(projectId), 'project.read');
  if (!Number.isInteger(page) || page < 1 || !Number.isFinite(x) || !Number.isFinite(y))
    throw new AppError('invalid_input', 'No such place.');
  const build = (
    await db.query(
      `select edit_map_state, edit_map_digest, revision_id, pdf_digest
       from builds where id = $1 and project_id = $2`,
      [id(buildId), projectId],
    )
  ).rows[0];
  if (!build) throw new AppError('not_found', 'No such build.');
  if (!build.pdf_digest) return refuse(UNAVAILABLE);
  if (build.edit_map_state === null)
    return refuse('This PDF is still being prepared for editing. Try again in a moment.', {
      pending: true,
    });
  if (build.edit_map_state === 'skipped')
    return refuse('Editing in the PDF is available only for pdfLaTeX papers.');
  if (build.edit_map_state !== 'ready' || !build.edit_map_digest || !build.revision_id)
    return refuse(UNAVAILABLE);
  const map = await mapOf(store, build.edit_map_digest);
  if (!map) return refuse(UNAVAILABLE);

  const sheet = Object.hasOwn(map.pages, String(page)) ? map.pages[String(page)] : undefined;
  if (!sheet) return refuse(ELSEWHERE);
  // From the top-left, y-down space of the viewer to PDF points from the lower-left.
  const X = sheet.view[0] + x;
  const Y_ = sheet.view[3] - y;
  const hit = lookup(map.marks, page, X, Y_, sheet.items);
  if ('refused' in hit) return refuse(plain(hit.why), { detail: hit.why });

  // The file the piece is in, as the build had it.
  const built = (
    await db.query(
      'select file_id, digest from revision_files where revision_id = $1 and path = $2',
      [build.revision_id, hit.file],
    )
  ).rows[0] as { file_id: string; digest: string } | undefined;
  if (!built) return refuse(ELSEWHERE, { detail: `${hit.file} is not in the built revision` });
  const builtBytes = await store.get(built.digest);
  const then = builtBytes && decodeFile(builtBytes);
  if (!then || !then.editable) return refuse(ELSEWHERE, { detail: 'built file is not text' });
  if (!(hit.from >= 0 && hit.from < hit.to && hit.to <= then.text.length))
    return refuse(UNAVAILABLE, { detail: 'the piece is outside its file' });
  const expected = then.text.slice(hit.from, hit.to);

  // The same file now: it may have been renamed, edited or deleted since.
  const file = (
    await db.query(
      'select id, path, digest, eol, bom, head_seq from files where id = $1 and project_id = $2',
      [built.file_id, projectId],
    )
  ).rows[0];
  if (!file) return refuse('That part of the PDF came from a file that is no longer in the paper.');
  if (!file.eol) return refuse(ELSEWHERE, { detail: 'the file is not editable text' });
  const now = decodeFile(await currentBytes(db, store, file));
  if (!now.editable) return refuse(ELSEWHERE, { detail: 'the file is not editable text' });
  const span = carrySpan(then.text, now.text, hit.from, hit.to);
  if (!span || now.text.slice(span.from, span.to) !== expected) return refuse(CHANGED);
  const canEdit = can(role, 'file.write');
  return {
    fileId: file.id,
    path: file.path,
    kind: hit.kind,
    from: span.from,
    to: span.to,
    text: expected,
    canEdit,
    canPropose: !canEdit && can(role, 'proposal.create'),
  };
}

/** The most lines of context `carrySpan` adds around a span's own lines to make them unique. */
const MAX_CONTEXT = 50;

/** How many times `window` occurs as whole lines in `text` (counting up to 2), and where first. */
function occurrences(text: string, window: string): { count: number; at: number } {
  const hay = '\n' + text + '\n';
  const needle = '\n' + window + '\n';
  let count = 0;
  let at = -1;
  for (let i = hay.indexOf(needle); i >= 0 && count < 2; i = hay.indexOf(needle, i + 1)) {
    if (count === 0) at = i; // the window starts at hay[i + 1], which is text[i]
    count++;
  }
  return { count, at };
}

/**
 * Where a stretch [from, to) of `built` is in `now`, or null unless that is certain.
 *
 * Certain means: the lines the stretch is on are unchanged, the line diff of the two texts keeps
 * them together, and those lines, with as little unchanged context around them as makes it so
 * (expanded a line at a time on both sides, never past a change), occur exactly once in each
 * text, at the place the diff maps them to. The stretch then moves by that place's offset.
 *
 * A context that could only grow on one side because the other side was changed is not enough:
 * of two identical lines, one deleted, the one that is left can then be either.
 * What a text diff cannot tell apart is not told apart: a passage deleted and the same passage,
 * with the same lines around it, typed again elsewhere is taken to be the one that was built.
 */
export function carrySpan(
  built: string,
  now: string,
  from: number,
  to: number,
): { from: number; to: number } | null {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) return null;
  if (to > built.length) return null;
  if (built === now) return { from, to };
  const diff = diffLinesFar(built, now);
  if (!diff) return null;

  const bLines = built.split('\n');
  const nLines = now.split('\n');
  // Where each built line is now, if it was kept; and where each line starts.
  const toNow = new Int32Array(bLines.length).fill(-1);
  let bi = 0;
  let ni = 0;
  for (const d of diff) {
    if (d.op === ' ') toNow[bi++] = ni++;
    else if (d.op === '-') bi++;
    else ni++;
  }
  if (bi !== bLines.length || ni !== nLines.length) return null;
  const starts = (lines: string[]) => {
    const out = new Array<number>(lines.length);
    let s = 0;
    for (let i = 0; i < lines.length; i++) {
      out[i] = s;
      s += lines[i].length + 1;
    }
    return out;
  };
  const bStart = starts(bLines);
  const nStart = starts(nLines);
  const lineOf = (offset: number) => {
    let lo = 0;
    let hi = bLines.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (bStart[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const first = lineOf(from);
  const last = lineOf(Math.max(from, to - 1));
  // Line `l` is kept and follows line `l - 1` now as it did then.
  const joined = (l: number) => toNow[l] >= 0 && toNow[l - 1] >= 0 && toNow[l] === toNow[l - 1] + 1;
  if (toNow[first] < 0) return null;
  for (let l = first + 1; l <= last; l++) if (!joined(l)) return null;

  let a = first;
  let b = last;
  for (let k = 0; k <= MAX_CONTEXT; k++) {
    if (k > 0) {
      // One more line on each side, unless the file ends there. A change there: not certain.
      if (a > 0) {
        if (!joined(a)) return null;
        a--;
      }
      if (b < bLines.length - 1) {
        if (!joined(b + 1)) return null;
        b++;
      }
    }
    const window = bLines.slice(a, b + 1).join('\n');
    const inBuilt = occurrences(built, window);
    const inNow = occurrences(now, window);
    if (inBuilt.count === 1 && inNow.count === 1) {
      // Both the diff and the search must put the window at the same place.
      if (inBuilt.at !== bStart[a] || inNow.at !== nStart[toNow[a]]) return null;
      const shift = nStart[toNow[first]] - bStart[first];
      const span = { from: from + shift, to: to + shift };
      return now.slice(span.from, span.to) === built.slice(from, to) ? span : null;
    }
    // Already the whole file on both sides and still not unique.
    if (a === 0 && b === bLines.length - 1) return null;
  }
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The longest stretch, replacement and reason an edit from the PDF may have. */
const MAX_PIECE = 20_000;
const MAX_REASON = 1000;

export type PieceEdit = {
  /** Chosen by the client; a retry sends the same key and is applied once. */
  key: string;
  /** The click `pieceAt` answered: the piece is looked up again from it at Apply. */
  page: number;
  x: number;
  y: number;
  /** What the stretch said when it was shown: `pieceAt`'s `text`. */
  expected: string;
  replacement: string;
  /** Propose the edit instead of making it. */
  propose?: boolean;
  /** With `propose`: why. */
  reason?: string;
};
export type PieceEditResult =
  | { result: 'applied' }
  | { result: 'duplicate' }
  | { result: 'conflict' }
  | { result: 'proposed'; id: string };

function editOf(input: unknown): PieceEdit {
  const bad = (what: string) =>
    new AppError('invalid_input', `That edit cannot be applied: ${what}.`);
  const e = input as Partial<PieceEdit> | null;
  if (!e || typeof e !== 'object') throw bad('it is not an edit');
  if (typeof e.key !== 'string' || !UUID.test(e.key)) throw bad('its key is not valid');
  if (
    !Number.isInteger(e.page) ||
    (e.page as number) < 1 ||
    !Number.isFinite(e.x) ||
    !Number.isFinite(e.y)
  )
    throw bad('its place is not valid');
  if (typeof e.expected !== 'string' || typeof e.replacement !== 'string')
    throw bad('its text is missing');
  if (e.expected.length > MAX_PIECE || e.replacement.length > MAX_PIECE)
    throw bad('it is too large');
  if (e.replacement.includes('\r')) throw bad('it has a carriage return');
  if (e.propose !== undefined && typeof e.propose !== 'boolean') throw bad('its flag is invalid');
  if (e.reason !== undefined && (typeof e.reason !== 'string' || e.reason.length > MAX_REASON))
    throw bad('its reason is invalid');
  return {
    key: e.key,
    page: e.page as number,
    x: e.x as number,
    y: e.y as number,
    expected: e.expected,
    replacement: e.replacement,
    propose: e.propose,
    reason: e.reason,
  };
}

/**
 * Replace the piece `pieceAt` finds at the click (page, x, y) on the build `buildId` with
 * `replacement`, or with `propose` propose it. Only if that click still reaches a piece of
 * `fileId` that says `expected`: otherwise `{ result: 'conflict' }` and nothing is written. A writer's edit goes through `runCommand`, which checks the stretch
 * again under the file's lock and that the replacement stays inside its piece (`contained`).
 */
export async function editPiece(
  pool: pg.Pool,
  store: BlobStore,
  userId: string,
  projectId: string,
  buildId: string,
  fileId: string,
  input: unknown,
): Promise<PieceEditResult> {
  const edit = editOf(input);
  await authorize(pool, userId, id(projectId), edit.propose ? 'proposal.create' : 'file.write');
  const file = (
    await pool.query('select 1 from files where id = $1 and project_id = $2 and eol is not null', [
      id(fileId),
      projectId,
    ])
  ).rows[0];
  if (!file) throw new AppError('not_found', 'No such file.');
  // A retry of an edit that was made: the text now says the replacement, so it would read as a
  // conflict below. runCommand answers it as the duplicate it is.
  const seen = edit.propose
    ? undefined
    : (await pool.query('select file_id from file_commands where key = $1', [edit.key])).rows[0];
  if (seen?.file_id === fileId) return { result: 'duplicate' };

  // The lookup again, now: offsets from the click are not trusted at Apply. Someone may have
  // put an identical copy of the piece's line above it in between, and the old offsets would
  // then read the same text in the copy. carrySpan refuses that case.
  const piece = await pieceAt(pool, store, userId, projectId, buildId, edit.page, edit.x, edit.y);
  if ('refused' in piece || piece.fileId !== fileId || piece.text !== edit.expected)
    return { result: 'conflict' };

  const doc = new Y.Doc();
  for (const update of await loadUpdates(pool, store, fileId)) Y.applyUpdate(doc, update);
  const text = doc.getText(TEXT);
  if (text.toString().slice(piece.from, piece.to) !== edit.expected) return { result: 'conflict' };
  // The stretch as two positions that follow the text. The start holds on to the stretch's first
  // character (assoc 0, to the right) and the end to its last (assoc -1, to the left): text typed
  // just before or just after the stretch, between these and the command, stays outside it, so
  // the command still finds exactly the characters that were checked or else a conflict.
  const at = (index: number, assoc: number) =>
    Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, index, assoc));
  const from = at(piece.from, 0);
  const to = at(piece.to, -1);

  if (edit.propose) {
    const made = await propose(pool, store, userId, projectId, fileId, {
      from,
      to,
      replacement: edit.replacement,
      reason: edit.reason,
    });
    // `propose` reads the text again: if it changed in between, the proposal is not of what the
    // person saw. Take it back.
    const gone = await pool.query(
      'delete from proposals where id = $1 and expected <> $2 returning id',
      [made, edit.expected],
    );
    return gone.rows[0] ? { result: 'conflict' } : { result: 'proposed', id: made };
  }
  const done = await runCommand(pool, store, userId, fileId, {
    key: edit.key,
    from,
    to,
    expected: edit.expected,
    replacement: edit.replacement,
    contained: true,
  });
  return { result: done.result };
}
