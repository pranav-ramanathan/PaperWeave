import type { RestoreNote } from '@paperweave/server';
import { expect, test } from 'vitest';
import {
  applyWords,
  goneWords,
  heldWords,
  isNews,
  restoreChanges,
  restoreHistory,
  restoredWords,
  RestoreWatch,
  whyGone,
} from './restored';

const note = (more: Partial<RestoreNote> = {}): RestoreNote => ({
  id: 'id-9',
  number: 9,
  from: 3,
  fromName: 'Sent to the workshop',
  by: 'ana@example.org',
  at: '2026-11-24T14:02:31.000Z',
  kept: { id: 'id-8', number: 8 },
  ...more,
});

test('a restore is news only to an editor that had the file, and only once', () => {
  expect(isNews(9, 8)).toBe(true);
  expect(isNews(9, 0)).toBe(true);
  // The button pressed twice, or the listener catching up: the same number again.
  expect(isNews(9, 9)).toBe(false);
  expect(isNews(0, 0)).toBe(false);
  // Not loaded yet: what it loads is the restored text already.
  expect(isNews(9, null)).toBe(false);
});

test('the words say who restored the paper, to what, and where the paper as it was is kept', () => {
  expect(restoredWords(note(), 'ben@example.org', '14:02')).toBe(
    'ana@example.org restored this paper to revision 3 (Sent to the workshop) at 14:02. It is now revision 9. The paper as it was just before, with everything saved until then, is kept as revision 8. Anything typed after that moment is still in the text.',
  );
  expect(restoredWords(note(), 'ana@example.org', '14:02')).toMatch(
    /^You restored this paper to revision 3 \(Sent to the workshop\) at 14:02\. /,
  );
  expect(restoredWords(note({ fromName: null }), 'ben@example.org', '14:02')).toMatch(
    /^ana@example\.org restored this paper to revision 3 at 14:02\. /,
  );
});

test('what is not known is left out, not guessed', () => {
  // The person who restored it has since left the service; the revision restored is gone.
  expect(
    restoredWords(
      note({ by: null, from: null, fromName: null, kept: null }),
      'ben@example.org',
      '14:02',
    ),
  ).toBe(
    'This paper was restored to an earlier revision at 14:02. It is now revision 9. Anything typed after that moment is still in the text.',
  );
  expect(restoreChanges('p1', note({ kept: null }))).toBeNull();
});

test('someone whose own edits are held is not told they are in the text', () => {
  expect(restoredWords(note(), 'ben@example.org', '14:02', true)).not.toContain(
    'still in the text',
  );
});

test('a long name is cut short', () => {
  expect(restoredWords(note({ fromName: 'x'.repeat(60) }), 'b@example.org', '14:02')).toContain(
    `revision 3 (${'x'.repeat(40)}…) at`,
  );
});

test('the changes shown are from the paper as it was to the restore', () => {
  expect(restoreChanges('p1', note())).toBe('/projects/p1/revisions/id-9/diff/id-8');
});

test('why an open file is no longer served is read off the list of files', () => {
  const files = [{ id: 'f1' }, { id: 'f2' }];
  // Not theirs to list any more: they are off the paper.
  expect(whyGone(null, 'f1')).toEqual({ why: 'off' });
  // Still in the list (it stopped being text, say): nothing more is known.
  expect(whyGone({ files, restore: null }, 'f1')).toBe(null);
  // Not in the list: the restore the server names took it out, or else it was deleted.
  expect(whyGone({ files, restore: note() }, 'f3')).toEqual({ why: 'restore', restore: note() });
  expect(whyGone({ files, restore: null }, 'f3')).toEqual({ why: 'deleted' });
});

test('the words for a file that is gone say what took it and where it still is', () => {
  expect(goneWords({ why: 'restore', restore: note() }, 'ben@example.org', '14:02')).toBe(
    'ana@example.org restored this paper to revision 3 (Sent to the workshop) at 14:02. This file is not in that revision, so it is no longer in the paper. The paper as it was just before, with this file, is kept as revision 8.',
  );
  expect(
    goneWords(
      { why: 'restore', restore: note({ kept: null, by: null }) },
      'b@example.org',
      '14:02',
    ),
  ).toBe(
    'This paper was restored to revision 3 (Sent to the workshop) at 14:02. This file is not in that revision, so it is no longer in the paper.',
  );
  expect(goneWords({ why: 'deleted' }, 'ben@example.org', '')).toBe(
    'This file has been deleted from the paper. The revision saved just before still has it.',
  );
  expect(goneWords({ why: 'off' }, 'ben@example.org', '')).toBe(
    'You are no longer a member of this paper, or its owner has deleted it.',
  );
});

test('a merge is said in its own words: who merged which version into which paper', () => {
  const merged = (more: Partial<RestoreNote> = {}) =>
    note({
      from: null,
      fromName: null,
      merge: { paper: 'v1', version: 'camera-ready', revision: 4 },
      ...more,
    });
  expect(restoredWords(merged(), 'ben@example.org', '14:02')).toBe(
    'ana@example.org merged the version “camera-ready” into this paper at 14:02. It is now revision 9. The paper as it was is revision 8. Anything typed after that moment is still in the text.',
  );
  expect(restoredWords(merged(), 'ana@example.org', '14:02')).toMatch(/^You merged the version /);
  // The main paper brought into a version.
  expect(
    restoredWords(
      merged({ merge: { paper: 'p0', version: null, revision: 7 } }),
      'ben@example.org',
      '14:02',
      true,
    ),
  ).toBe(
    'ana@example.org merged the main paper into this version at 14:02. It is now revision 9. The paper as it was is revision 8.',
  );
  expect(restoredWords(merged({ by: null }), 'ben@example.org', '14:02')).toMatch(
    /^The version “camera-ready” was merged into this paper at 14:02\./,
  );
  // What a pull brought from GitHub is not called a version: the paper has none by that name.
  const github = { paper: 'm1', version: 'GitHub', revision: 3, github: true as const };
  expect(restoredWords(merged({ merge: github }), 'ben@example.org', '14:02')).toBe(
    'ana@example.org merged the changes from GitHub into this paper at 14:02. It is now revision 9. The paper as it was is revision 8. Anything typed after that moment is still in the text.',
  );
  expect(restoredWords(merged({ merge: github, by: null }), 'ben@example.org', '14:02')).toMatch(
    /^The changes from GitHub were merged into this paper at 14:02\./,
  );
  // The comparison links are the restore's: the paper as it was beside the merge.
  expect(restoreHistory('p1', merged())).toBe('/projects/p1/history?from=id-8&to=id-9');
  // A file the merge took out of the paper.
  expect(goneWords({ why: 'restore', restore: merged() }, 'ben@example.org', '14:02')).toBe(
    'ana@example.org merged the version “camera-ready” into this paper at 14:02. This file was taken out by the merge, so it is no longer in the paper. The paper as it was just before, with this file, is kept as revision 8.',
  );
});

test('the history page opens on the restore, or on the timeline if the paper before was not kept', () => {
  expect(restoreHistory('p1', note())).toBe('/projects/p1/history?from=id-8&to=id-9');
  expect(restoreHistory('p1', note({ kept: null }))).toBe('/projects/p1/history');
});

test('edits held across a restore or a merge are told which it was', () => {
  // The restore's words are unchanged, and are what is said when no note came with the news.
  const restore =
    'This paper was restored to an earlier revision while you were offline. Your edits from before that are not saved.';
  expect(heldWords(note())).toBe(restore);
  expect(heldWords(null)).toBe(restore);
  expect(applyWords(note())).toBe('Apply my edits to the restored paper');
  expect(applyWords(null)).toBe('Apply my edits to the restored paper');
  const merge = { paper: 'v1', version: 'camera-ready', revision: 4 };
  expect(heldWords(note({ merge }))).toBe(
    'This paper was changed by a merge while you were offline. Your edits from before that are not saved.',
  );
  expect(applyWords(note({ merge }))).toBe('Apply my edits to the merged paper');
});

test("a connection's unsent edits are held after a restore made while it was away, until kept", () => {
  const w = new RestoreWatch();
  // The first ticket: nothing is held, whatever is unsent (the text it loads is the restored one).
  expect(w.ticket(2, note({ number: 2 }), true)).toBe(false);
  expect(w.synced()).toBeNull();
  expect(w.seen).toBe(2);
  // Away with nothing unsent: not held, and the restore is news once synced.
  expect(w.ticket(3, note({ number: 3 }), false)).toBe(false);
  expect(w.synced()?.number).toBe(3);
  // Away with an unsent edit: held, and held again on every attempt until the person decides.
  expect(w.ticket(4, note({ number: 4 }), true)).toBe(true);
  expect(w.held).toBe(4);
  expect(w.ticket(4, note({ number: 4 }), true)).toBe(true);
  w.keep();
  expect([w.held, w.seen]).toEqual([null, 4]);
  expect(w.ticket(4, note({ number: 4 }), true)).toBe(false);
  // Nothing held: keeping changes nothing.
  w.keep();
  expect(w.seen).toBe(4);
  // A restore made while connected is seen, and said once.
  expect(w.heard(5)).toBe(true);
  expect(w.heard(5)).toBe(false);
});
