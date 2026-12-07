import { describe, expect, test } from 'vitest';
import { joined, linesOf, listText, type PdfRun, printedList, runsIn } from './biblist';

const VIEW = [0, 0, 612, 792];
/** A run as pdf.js gives it, from where it is on the page (points from the top). */
const run = (str: string, x: number, y: number, size: number, width: number, fontName = 'f2') =>
  ({ str, transform: [size, 0, 0, size, x, VIEW[3]! - y], width, fontName }) satisfies PdfRun;

// What pdf.js reads in the references of a one-column `article` with `plain` (TeX Live 2022): the
// heading, four entries, emphasis in another face, the raised "A" of LaTeX, and two entries whose
// lines run on after a hyphen. With the paper's last line above and its page number below.
const PLAIN = [
  run('types [3, 1]. A long one [2].', 125.8, 178.64, 10.9091, 130.36),
  run('', 125.8, 213.02, 14.3462, 0, 'f1'),
  run('References', 125.8, 213.02, 14.3462, 75.52, 'f1'),
  run('[1] Donald E. Knuth.', 125.8, 237.37, 10.9091, 102.73),
  run(' ', 228.53, 237.37, 10.9091, 4.83),
  run('The TEXbook', 233.36, 237.37, 10.9091, 62.44, 'f3'),
  run('. Addison-Wesley, 1984.', 295.8, 237.37, 10.9091, 114.35),
  run('[2] Leslie Lamport.', 125.8, 259.88, 10.9091, 93.81),
  run(' ', 219.61, 259.88, 10.9091, 9.63),
  run('L', 229.24, 259.88, 10.9091, 6.84, 'f3'),
  run('A', 232.07, 257.87, 7.9701, 6.35, 'f4'),
  run('TEX:', 236.75, 259.88, 10.9091, 23.41, 'f3'),
  run(' ', 260.15, 259.88, 10.9091, 7.97, 'f3'),
  run('A Document Preparation System', 268.13, 259.88, 10.9091, 160.88, 'f3'),
  run('.', 429.01, 259.88, 10.9091, 3.03),
  run(' ', 432.04, 259.88, 10.9091, 9.62),
  run('Addison-', 441.66, 259.88, 10.9091, 42.79),
  run('Wesley, 2nd edition, 1994.', 142.77, 273.43, 10.9091, 124.3),
  run(
    '[3] Petru Nicolaescu, Kevin Jahns, Michael Derntl, and Ralf Klamma. Near',
    125.8,
    295.95,
    10.9091,
    358.66,
  ),
  run(
    'real-time peer-to-peer shared editing on extensible data types. In',
    142.77,
    309.5,
    10.9091,
    316.67,
  ),
  run(' ', 459.44, 309.5, 10.9091, 4.1),
  run('Pro-', 463.53, 309.5, 10.9091, 20.92, 'f3'),
  run('ceedings of GROUP', 142.77, 323.05, 10.9091, 94.64, 'f3'),
  run(', pages 39–49, 2016.', 237.4, 323.05, 10.9091, 95.21),
  run(
    '[4] Marc Shapiro, Nuno Preguica, Carlos Baquero, and Marek Zawirski.',
    125.8,
    345.56,
    10.9091,
    358.66,
  ),
  run('Conflict-free replicated data types. In', 142.77, 359.11, 10.9091, 178.15),
  run(' ', 320.92, 359.11, 10.9091, 3.15),
  run('Stabilization, Safety, and Security', 324.07, 359.11, 10.9091, 160.39, 'f3'),
  run('of Distributed Systems', 142.77, 372.66, 10.9091, 106.78, 'f3'),
  run(', pages 386–400, 2011.', 249.55, 372.66, 10.9091, 106.12),
  run('1', 302.4, 699.05, 10.9091, 5.45),
];
/** The block's rectangle, as the build gives it: from the heading to the last entry. */
const RECT = { x: 125.8, y: 202, w: 358.66, h: 175 };

describe('a numbered list (plain)', () => {
  const list = printedList([runsIn({ view: VIEW, items: PLAIN }, RECT)])!;

  test('is read from the runs in its rectangle only, and the heading is not an entry', () => {
    expect(list).not.toBeNull();
    expect(joined(list.head.map((r) => r.line))).toBe('References');
    expect(list.body).toEqual({ size: 10.9, font: 'f2' });
  });

  test('its entries are in the printed order, with their labels and words', () => {
    expect(list.entries.map((e) => e.label)).toEqual(['[1]', '[2]', '[3]', '[4]']);
    expect(list.entries.map((e) => e.text)).toEqual([
      '[1] Donald E. Knuth. The TEXbook. Addison-Wesley, 1984.',
      '[2] Leslie Lamport. LATEX: A Document Preparation System. Addison-Wesley, 2nd edition, 1994.',
      '[3] Petru Nicolaescu, Kevin Jahns, Michael Derntl, and Ralf Klamma. Near real-time peer-to-peer shared editing on extensible data types. In Pro-ceedings of GROUP, pages 39–49, 2016.',
      '[4] Marc Shapiro, Nuno Preguica, Carlos Baquero, and Marek Zawirski. Conflict-free replicated data types. In Stabilization, Safety, and Security of Distributed Systems, pages 386–400, 2011.',
    ]);
    expect(list.entries.map((e) => e.rows.length)).toEqual([1, 2, 3, 3]);
    expect(listText(list)).toMatch(/^References \[1\] Donald E\. Knuth\./);
  });

  test('the raised A of LaTeX is on its line, not a line of its own', () => {
    const lamport = list.entries[1]!.rows[0]!.line;
    expect(lamport.y).toBeCloseTo(259.88, 2);
    expect(lamport.runs.map((r) => r.s)).toContain('A');
  });
});

test('right-aligned labels: "[9]" starts right of "[10]", and still starts its entry', () => {
  const items: PdfRun[] = [];
  let y = 100;
  for (let n = 8; n <= 11; n++) {
    const x = n < 10 ? 130.9 : 125.8;
    items.push(run(`[${n}] Author ${n}. A title that runs on`, x, y, 10, 300));
    items.push(run(`to a second line, ${2000 + n}.`, 148.5, y + 13.5, 10, 120));
    y += 32;
  }
  const list = printedList([runsIn({ view: VIEW, items }, { x: 120, y: 90, w: 400, h: 140 })])!;
  expect(list.head).toEqual([]);
  expect(list.entries.map((e) => e.label)).toEqual(['[8]', '[9]', '[10]', '[11]']);
  expect(list.entries[1]!.text).toBe('[9] Author 9. A title that runs on to a second line, 2009.');
});

test('author–year (no labels): an entry starts at the margin and its lines hang in', () => {
  const items = [
    run('Knuth, D. E. (1984).', 125.8, 100, 10, 90),
    run('The TeXbook', 218, 100, 10, 55, 'f3'),
    run('. Addison-Wesley.', 273, 100, 10, 80),
    run('Lamport, L. (1994). A document preparation system, which needs a', 125.8, 113.5, 10, 340),
    run('second line. Addison-Wesley.', 143.8, 127, 10, 140),
  ];
  const list = printedList([runsIn({ view: VIEW, items }, { x: 120, y: 90, w: 400, h: 45 })])!;
  expect(list.entries.map((e) => [e.label, e.text])).toEqual([
    ['', 'Knuth, D. E. (1984). The TeXbook. Addison-Wesley.'],
    [
      '',
      'Lamport, L. (1994). A document preparation system, which needs a second line. Addison-Wesley.',
    ],
  ]);
});

test('an entry broken across two pages goes on in the second piece', () => {
  const one = [
    run('References', 125.8, 600, 14.3, 75, 'f1'),
    run('[1] Donald E. Knuth. The TeXbook.', 125.8, 624, 10.9, 180),
    run('[2] Leslie Lamport. A document preparation system, and', 125.8, 646, 10.9, 340),
  ];
  const two = [
    run('more of its title. Addison-Wesley, 1994.', 142.77, 130, 10.9, 200),
    run('[3] Marc Shapiro. Conflict-free replicated data types.', 125.8, 152, 10.9, 300),
  ];
  const list = printedList([
    runsIn({ view: VIEW, items: one }, { x: 120, y: 590, w: 400, h: 60 }),
    runsIn({ view: VIEW, items: two }, { x: 120, y: 120, w: 400, h: 40 }),
  ])!;
  expect(list.entries.map((e) => e.rows.map((r) => r.piece))).toEqual([[0], [0, 1], [1]]);
  expect(list.entries[1]!.text).toBe(
    '[2] Leslie Lamport. A document preparation system, and more of its title. Addison-Wesley, 1994.',
  );
});

test('text that is not a list of references is not read as one', () => {
  // Nothing in the rectangle; a numbered list whose first line does not start an entry (a
  // rectangle that starts in the middle of one).
  expect(printedList([[]])).toBeNull();
  const items = [
    run('[1] Donald E. Knuth. The TeXbook, and', 125.8, 100, 10, 200),
    run('Addison-Wesley, 1984.', 142.77, 113.5, 10, 100),
    run('[2] Leslie Lamport. LaTeX.', 125.8, 127, 10, 150),
  ];
  expect(
    printedList([runsIn({ view: VIEW, items }, { x: 120, y: 110, w: 300, h: 20 })]),
  ).toBeNull();
  expect(
    printedList([runsIn({ view: VIEW, items }, { x: 120, y: 90, w: 300, h: 40 })]),
  ).not.toBeNull();
});

test('lines: a run within 0.4 of its size of a baseline is on that line', () => {
  const runs = runsIn(
    {
      view: VIEW,
      items: [run('a', 10, 100, 10, 5), run('b', 20, 103.9, 10, 5), run('c', 10, 104.1, 10, 5)],
    },
    { x: 0, y: 0, w: 600, h: 700 },
  );
  expect(linesOf(runs).map((l) => l.runs.map((r) => r.s).join(''))).toEqual(['ab', 'c']);
});
