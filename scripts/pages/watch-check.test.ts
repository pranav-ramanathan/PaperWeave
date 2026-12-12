import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const proof = `
import { watch } from 'node:fs';

function nextSave() {
  return new Promise((resolve) => {
    const watcher = watch(new URL('.', import.meta.url), (_event, file) => {
      if (file !== 'source.mjs') return;
      watcher.close();
      setImmediate(resolve);
    });
  });
}

if (!globalThis.ready) {
  globalThis.ready = true;
  const ready = nextSave();
  console.log('waiting to import source');
  await ready;
}

export const name = 'source value';
export async function check({ value }) {
  if (value === 'A') return;
  const saved = nextSave();
  console.log('checking B');
  await saved;
  throw new Error('B should never reach the verdict');
}
`;

test('drops a verdict when the source changes and changes back during a check', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'paperweave-watch-check-'));
  const check = join(dir, 'check.mjs');
  const source = join(dir, 'source.mjs');
  const saved = join(dir, 'saved.mjs');
  const save = async (value: 'A' | 'B') => {
    await writeFile(saved, `export const value = '${value}';\n`);
    await rename(saved, source);
  };
  try {
    await writeFile(check, proof);
    await save('A');
    const script = fileURLToPath(new URL('./watch-check.ts', import.meta.url));
    const child = spawn(process.execPath, [script, check, source], {
      stdio: ['ignore', 'pipe', 'inherit'],
      timeout: 5_000,
    });
    const closed = once(child, 'close');
    const output = createInterface({ input: child.stdout });
    const lines = output[Symbol.asyncIterator]();
    try {
      expect((await lines.next()).value).toBe('waiting to import source');
      await save('B');
      expect((await lines.next()).value).toBe('checking B');
      await save('A');
      expect((await lines.next()).value).toBe('PASS source value');
    } finally {
      output.close();
      child.kill();
      await closed;
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
