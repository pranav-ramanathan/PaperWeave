import { readFileSync, watch } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const files = process.argv.slice(2).map((path) => resolve(path));
if (files.length !== 2) throw new Error('Usage: node scripts/pages/watch-check.ts CHECK SOURCE');
const urls = files.map((file) => pathToFileURL(file).href);
const maxRuns = 1_000;
let previous: string[] = [];
let revision = 0;
let edits = 0;
let pending = Promise.resolve();

const readFiles = () => files.map((file) => readFileSync(file, 'utf8'));
const sameFiles = (a: string[], b: string[]) => a.every((content, index) => content === b[index]);

async function run(edit: number) {
  if (revision >= maxRuns) return;
  let contents: string[];
  try {
    contents = readFiles();
  } catch (error) {
    previous = [];
    console.error(error);
    return;
  }
  if (sameFiles(contents, previous)) return;

  let label = relative(process.cwd(), files[0]);
  let result = 'PASS';
  let failure: unknown;
  const version = ++revision;
  try {
    const { name, check } = await import(`${urls[0]}?revision=${version}`);
    if (typeof name !== 'string' || typeof check !== 'function')
      throw new Error('The check file must export a name and a check function');
    label = name;
    await check(await import(`${urls[1]}?revision=${version}`));
  } catch (error) {
    result = 'FAIL';
    failure = error;
  }
  if (revision === maxRuns) {
    console.log(`Restart the watcher after ${maxRuns} runs to clear its module cache.`);
    for (const watcher of watchers) watcher.close();
  }

  try {
    if (edit !== edits || !sameFiles(contents, readFiles())) return;
  } catch {
    previous = [];
    return;
  }
  previous = contents;
  if (result === 'FAIL') console.log(failure);
  console.log(`${result} ${label}`);
}

function queueRun() {
  const edit = ++edits;
  pending = pending.then(() => {
    if (edit === edits) return run(edit);
  });
}

const watchers = [...new Set(files.map(dirname))].map((dir) => {
  const names = files.filter((file) => dirname(file) === dir).map((file) => basename(file));
  return watch(dir, (_event, name) => {
    if (!name || names.includes(name)) queueRun();
  });
});
queueRun();
