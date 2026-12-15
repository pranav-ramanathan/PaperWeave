import { expect, test } from 'vitest';
import { LIMITS } from '../archive.ts';
import { fromRepo, toRepo, unmanagedContent } from './paths.ts';

const file = (path: string, size = 10, mode = '100644') => ({ path, mode, size });
const why = (path: string, mode = '100644', size = 10) => fromRepo('', file(path, size, mode));

test('the files of a paper are managed, as a plain file or an executable one', () => {
  for (const p of ['main.tex', 'sec/intro.tex', 'refs.bib', 'fig/plot.png', 'main.bbl', 'run.py'])
    expect(why(p)).toEqual({ path: p, reason: '' });
  expect(why('main.tex', '100755')).toEqual({ path: 'main.tex', reason: '' });
});

test('each left-out path says why', () => {
  const cases: [string, string, string][] = [
    ['main.tex', '120000', 'a symbolic link'],
    ['lib', '160000', 'a submodule'],
    ['.github/workflows/ci.yml', '100644', 'it is in Git’s or GitHub’s own folder'],
    ['.github/x.tex', '100644', 'it is in Git’s or GitHub’s own folder'],
    ['.git/config.tex', '100644', 'it is in Git’s or GitHub’s own folder'],
    ['sub/.git/a.tex', '100644', 'it is in Git’s or GitHub’s own folder'],
    ['.GIT/a.tex', '100644', 'it is in Git’s or GitHub’s own folder'],
    ['sub/.Git/a.tex', '100644', 'it is in Git’s or GitHub’s own folder'],
    ['.GitHub/a.tex', '100644', 'it is in Git’s or GitHub’s own folder'],
    ['main.aux', '100644', 'build output, made again on compile'],
    ['main.synctex.gz', '100644', 'build output, made again on compile'],
    ['latexmkrc', '100644', 'build script, never run'],
    ['Makefile', '100644', 'not a file type a paper uses'],
    ['.gitignore', '100644', 'not a file type a paper uses'],
    ['fig.svg', '100644', 'LaTeX cannot use this picture as it is: convert it to PDF or PNG'],
    ['__MACOSX/a.tex', '100644', 'it is not a file type a paper uses'],
    ['caf\u0065\u0301.tex', '100644', 'its name is not in composed Unicode (NFC)'],
    [
      'a%b.tex',
      '100644',
      'LaTeX cannot use a file name with % # " { or } in it. Choose another name.',
    ],
  ];
  for (const [path, mode, reason] of cases) expect(why(path, mode)?.reason, path).toBe(reason);
  expect(why(`${'a'.repeat(256)}.tex`)?.reason).toMatch(/too long|over 255 bytes/);
  expect(why(`${'é'.repeat(130)}.tex`)?.reason).toMatch(/over 255 bytes/);
  expect(why('big.pdf', '100644', LIMITS.fileBytes + 1)?.reason).toBe('it is over 50 MB');
  expect(why('big.pdf', '100644', LIMITS.fileBytes)?.reason).toBe('');
});

test('an LFS pointer is left out by what is in it; a file that only mentions LFS is not', () => {
  const pointer = new TextEncoder().encode(
    'version https://git-lfs.github.com/spec/v1\noid sha256:' + '0'.repeat(64) + '\nsize 12345\n',
  );
  expect(unmanagedContent(pointer)).toMatch(/Git LFS pointer/);
  expect(
    unmanagedContent(new TextEncoder().encode('\\section{LFS}\nversion https://git-lfs')),
  ).toBe('');
  expect(unmanagedContent(new Uint8Array())).toBe('');
});

test('a folder link strips its folder on the way in and adds it on the way out', () => {
  expect(fromRepo('paper', file('paper/main.tex'))).toEqual({ path: 'main.tex', reason: '' });
  expect(fromRepo('paper', file('paper/sec/a.tex'))).toEqual({ path: 'sec/a.tex', reason: '' });
  expect(fromRepo('paper', file('main.tex'))).toBeNull();
  expect(fromRepo('paper', file('paperx/main.tex'))).toBeNull();
  expect(fromRepo('paper', file('paper'))).toBeNull();
  expect(fromRepo('', { path: 'sec', mode: '040000' })).toBeNull();
  expect(toRepo('paper', 'sec/a.tex', 10)).toEqual({ path: 'paper/sec/a.tex', reason: '' });
  expect(toRepo('', 'sec/a.tex', 10)).toEqual({ path: 'sec/a.tex', reason: '' });
  // A link to GitHub's own folder reaches nothing in it, whatever the paper's path.
  expect(toRepo('.github', 'workflows/x.yml', 10).reason).toBe(
    'it is in Git’s or GitHub’s own folder',
  );
  expect(fromRepo('.github', file('.github/workflows/x.yml'))?.reason).toBe(
    'it is in Git’s or GitHub’s own folder',
  );
  expect(toRepo('', '.github/workflows/x.yml', 10).reason).toBe(
    'it is in Git’s or GitHub’s own folder',
  );
  expect(toRepo('', '.Git/a.tex', 10).reason).toBe('it is in Git’s or GitHub’s own folder');
});

/** mulberry32: the same paths every run, so a failure can be replayed. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PARTS = [
  'sec',
  'fig',
  'paper',
  'a',
  '.github',
  '.git',
  '.GIT',
  '.GitHub',
  '__MACOSX',
  'workflows',
  '.',
  '..',
  '',
  'caf\u00e9',
  'cafe\u0301',
  'x%y',
  'b c',
  'é'.repeat(130),
];
const NAMES = [
  'main.tex',
  'refs.bib',
  'plot.png',
  'main.aux',
  'main.bbl',
  'Makefile',
  'latexmkrc',
  '.gitignore',
  'ci.yml',
  'pic.svg',
  'paperweave-toolchain.json',
  'paperweave-review.json',
  'data.csv',
  'run.sh',
  '.DS_Store',
  'caf\u0065\u0301.tex',
  'a{b}.tex',
  'x'.repeat(260) + '.tex',
];
const FOLDERS = ['', 'paper', 'docs/paper', '.github', 'caf\u00e9'];
const MODES = ['100644', '100644', '100644', '100755', '120000', '160000'];

test('property: a pull keeps a path exactly when a push may write it, and a folder link never names a path outside its folder', () => {
  const r = random(47);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  for (let i = 0; i < 20_000; i++) {
    const folder = pick(FOLDERS);
    const depth = Math.floor(r() * 3);
    const path = [...Array.from({ length: depth }, () => pick(PARTS)), pick(NAMES)].join('/');
    const size = r() < 0.05 ? LIMITS.fileBytes + 1 : Math.floor(r() * 1000);
    const mode = pick(MODES);
    const prefix = folder ? `${folder}/` : '';

    // From the paper's side: what a push may write, it writes inside the folder, and a pull of
    // that same entry gives the same path back, kept.
    const out = toRepo(folder, path, size);
    expect(out.path.startsWith(prefix)).toBe(true);
    const back = fromRepo(folder, { path: out.path, mode: '100644', size });
    expect(back).toEqual({ path, reason: out.reason });

    // From the repository's side: anything outside the folder is not seen; anything the pull
    // keeps, a push may write to the very same repository path.
    const repoPath = pick([path, `${prefix}${path}`, `other/${path}`]);
    const seen = fromRepo(folder, { path: repoPath, mode, size });
    if (!repoPath.startsWith(prefix)) {
      expect(seen).toBeNull();
      continue;
    }
    expect(seen).not.toBeNull();
    const pushed = toRepo(folder, seen!.path, size);
    expect(pushed.path).toBe(repoPath);
    if (mode === '100644' || mode === '100755') expect(seen!.reason).toBe(pushed.reason);
    else expect(seen!.reason).not.toBe('');
  }
});
