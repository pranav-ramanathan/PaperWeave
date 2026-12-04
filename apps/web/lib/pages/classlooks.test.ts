import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { TEMPLATES } from '../../../../packages/server/src/templates';
import { classFile, classLook, watchClass, type ClassFile } from './classlooks';
import { ARTICLE, frameFromLook } from './sheets';
import { reportOf } from './styles';

describe('classLook', () => {
  it('finds the checked-in look of every class that has one', async () => {
    for (const file of ['article', 'article-11pt', 'ieeetran', 'acmart', 'amsart'] as const) {
      const look = await classLook(file);
      expect(look, file).not.toBeNull();
      expect(look?.usable).toBe(true);
    }
  });
  it('names the file of a document class and its options', () => {
    expect(classFile('\\documentclass{article}')).toBe('article');
    expect(classFile('\\documentclass[10pt]{article}')).toBe('article');
    expect(classFile('\\documentclass[11pt]{article}')).toBe('article-11pt');
    expect(classFile('\\documentclass[ 11pt ]{report}')).toBe('article-11pt');
    expect(classFile('\\documentclass[conference]{IEEEtran}')).toBe('ieeetran');
    expect(classFile('\\documentclass[sigconf]{acmart}')).toBe('acmart');
    expect(classFile('\\documentclass{amsart}')).toBe('amsart');
    expect(classFile('')).toBeNull();
    expect(classFile('\\documentclass{constructor}')).toBeNull();
  });

  // The cause of a regression (G1-F5): the one `article` look, made at 10pt, drew every article,
  // and the app's article template is 11pt. Its first page had 46 lines a column, 343.7pt wide;
  // the build's has 40, 358.7pt wide, and the page was laid out again when that one came.
  it("draws a paper of no sample's options on the default page, not in another paper's look", () => {
    for (const line of [
      '\\documentclass[12pt]{article}',
      '\\documentclass[twocolumn]{article}',
      '\\documentclass[11pt,a5paper]{article}',
      '\\documentclass{IEEEtran}',
      '\\documentclass[journal]{IEEEtran}',
      '\\documentclass[conference,12pt]{IEEEtran}',
      '\\documentclass[acmsmall]{acmart}',
      '\\documentclass[11pt]{amsart}',
    ])
      expect(classFile(line), line).toBeNull();
  });
  it('draws every template of the app in the look made from its own class line', async () => {
    for (const t of TEMPLATES) {
      const main = t.files['main.tex'];
      const file = classFile(main);
      expect(file, t.id).not.toBeNull();
      const look = (await classLook(file))!;
      // The size TeX sets the template's body in, and its text block.
      const size = /\\documentclass\[[^\]]*?(\d+)pt/.exec(main)?.[1] ?? '10';
      expect(Math.round(look.body.size), `${t.id}: body size`).toBe(Number(size));
    }
    // The article template's page is the default page's (the probe's build of it), not 10pt's.
    const frame = frameFromLook({
      look: (await classLook('article-11pt'))!,
      report: reportOf((await classLook('article-11pt'))!),
    });
    expect(frame.colH / frame.lineH).toBe(ARTICLE.colH / ARTICLE.lineH);
    expect(Math.abs(frame.colW - ARTICLE.colW)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(frame.size - ARTICLE.size)).toBeLessThanOrEqual(0.1);
  });

  // The cause: the view is made before the file's text has arrived, so the class read at the
  // first draw was nothing, and the page was drawn in the default look.
  it('finds the class when the text arrives after the view is made', () => {
    const doc = new Y.Doc();
    const text = doc.getText('t');
    const seen: (ClassFile | null | undefined)[] = [];
    const stop = watchClass(text, (f) => seen.push(f), undefined);
    expect(seen).toEqual([undefined]);
    text.insert(0, '\\documentclass{article}\n');
    expect(seen.at(-1)).toBe('article');
    // Yjs complains (console.error) of taking away a handler it does not have.
    const complaint = vi.spyOn(console, 'error').mockImplementation(() => {});
    stop();
    expect(complaint).not.toHaveBeenCalled();
    complaint.mockRestore();
  });
  it('says no class for an empty file that has arrived, and reads it again when it fills', () => {
    const text = new Y.Doc().getText('t');
    const seen: (ClassFile | null | undefined)[] = [];
    watchClass(text, (f) => seen.push(f), null);
    expect(seen).toEqual([null]);
    text.insert(0, '\\documentclass[conference]{IEEEtran}');
    expect(seen.at(-1)).toBe('ieeetran');
  });
  it('stops watching once there is a text, so that typing does not change the look', () => {
    const text = new Y.Doc().getText('t');
    const seen: unknown[] = [];
    watchClass(text, (f) => seen.push(f), undefined);
    text.insert(0, '\\documentclass{article}');
    const n = seen.length;
    text.insert(0, '% a comment\n');
    expect(seen.length).toBe(n);
  });
});
