import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { TEMPLATES } from '../../../../packages/server/src/templates';
import { classFile, classLook, watchClass, type ClassFile } from './classlooks';
import { ARTICLE, frameFromLook } from './sheets';
import { reportOf } from './styles';

/** TeX points in a PDF point. */
const BP = 72.27 / 72;

describe('classLook', () => {
  it('finds the checked-in look of every class that has one', async () => {
    for (const file of [
      'article',
      'article-11pt',
      'article-12pt',
      'ieeetran',
      'acmart',
      'amsart',
    ] as const) {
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
    expect(classFile('\\documentclass[12pt]{article}')).toBe('article-12pt');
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
  // LaTeX's size10/11/12.clo: each size has its own body, line spacing, text block and indent.
  // The look of an article of each size is TeX's page at that size (its registers, typed out by
  // TeX, in looks.test.ts), and the default page (the probe's 11pt build) is the 11pt one.
  it.each([
    ['', 10, 345, 12, 15],
    ['[10pt]', 10, 345, 12, 15],
    ['[11pt]', 10.95, 360, 13.6, 17],
    ['[12pt]', 12, 390, 14.5, 17.62],
  ] as const)(
    'draws a \\documentclass%s{article} at its own size',
    async (options, size, textwidth, baselineskip, parindent) => {
      const look = (await classLook(classFile(`\\documentclass${options}{article}`)))!;
      expect(Math.abs(look.body.size - size)).toBeLessThanOrEqual(0.1);
      expect(look.tex?.baselineskip?.width).toBe(baselineskip);
      expect(Math.abs((look.tex?.parindent ?? 0) - parindent)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(look.textBlock.width - textwidth / BP)).toBeLessThanOrEqual(0.1);
      // What the page is drawn with: lines a column, and the column's width.
      const frame = frameFromLook({ look, report: reportOf(look) });
      expect(Math.abs(frame.colW - (textwidth * 96) / 72.27)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(frame.lineH - (baselineskip * 96) / 72.27)).toBeLessThanOrEqual(0.5);
      if (options === '[11pt]') {
        expect(frame.colH / frame.lineH).toBe(ARTICLE.colH / ARTICLE.lineH);
        expect(Math.abs(frame.colW - ARTICLE.colW)).toBeLessThanOrEqual(0.5);
      }
    },
  );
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
