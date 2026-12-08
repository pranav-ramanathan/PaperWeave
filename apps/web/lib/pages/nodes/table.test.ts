// A table's look on the page (table.ts, P30): its columns from the specification, its rules from
// what is between its rows, and the head of the caption the PDF printed.
import { floatParts } from '@paperweave/latex';
import { expect, test } from 'vitest';
import { columnsOf, isTable, printedHead, rulesOf } from './table';

const table = (body: string, spec = 'lr') =>
  `\\begin{table}\n  \\centering\n  \\begin{tabular}{${spec}}\n${body}  \\end{tabular}\n  \\caption{T.}\n\\end{table}`;
const rules = (src: string) => rulesOf(src, floatParts(src)!.table!);

test('tables are table and table*, not figures', () => {
  expect(isTable('table')).toBe(true);
  expect(isTable('table*')).toBe(true);
  expect(isTable('figure')).toBe(false);
  expect(isTable('tabular')).toBe(false);
});

test('columns: aligned as l, c and r; a | is a rule at its side; @{} takes the space away', () => {
  const col = (align: string, more = {}) => ({
    align,
    ruleLeft: false,
    ruleRight: false,
    padLeft: true,
    padRight: true,
    ...more,
  });
  expect(columnsOf('lrr')).toEqual([col('left'), col('right'), col('right')]);
  expect(columnsOf('|l|c|')).toEqual([
    col('left', { ruleLeft: true, ruleRight: true }),
    col('center', { ruleRight: true }),
  ]);
  expect(columnsOf('@{}l r@{}')).toEqual([
    col('left', { padLeft: false }),
    col('right', { padRight: false }),
  ]);
});

test('a column of any other kind, or an @{} with something in it, is not drawn', () => {
  for (const spec of ['lp{2cm}', 'lX', '>{\\bfseries}lr', 'l@{ -- }r', '*{3}{c}', ''])
    expect(columnsOf(spec), spec).toBeNull();
});

test('rules: one before each row and one after the last, from what is written between them', () => {
  expect(rules(table('    a & 1 \\\\\n    \\hline\n    b & 2 \\\\\n'))).toEqual([
    'none',
    'hline',
    'none',
  ]);
  expect(
    rules(
      table(
        '    \\toprule\n    a & 1 \\\\\n    \\midrule % the head\n    b & 2 \\\\\n    \\bottomrule\n',
      ),
    ),
  ).toEqual(['heavy', 'light', 'heavy']);
  // A row with no \\ of its own, and \hline written on the row's line.
  expect(rules(table('  \\hline a & 1 \\\\ b & 2\n'))).toEqual(['hline', 'none', 'none']);
});

test('a rule across some columns, or anything else between rows, leaves the table its picture', () => {
  expect(rules(table('    a & 1 \\\\\n    \\cline{1-1}\n    b & 2 \\\\\n'))).toBeNull();
  expect(rules(table('    a & 1 \\\\\n    \\addlinespace\n    b & 2 \\\\\n'))).toBeNull();
});

test('the head of the caption the PDF printed in the table', () => {
  expect(printedHead('Writers Median 1 4 Table 1: Merge latency.')).toBe('Table 1:');
  expect(printedHead('Table 2. Counts.')).toBe('Table 2.');
  expect(printedHead('Table\u00a03.1: Sub.')).toBe('Table 3.1:');
  expect(printedHead('Writers Median 1 4')).toBeNull();
});
