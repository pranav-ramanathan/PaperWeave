import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import type { BlobStore } from './blobs.ts';
import { lineNumbers, STORED_MAX, STORED_ONE, storedFile } from './labels.ts';

test('a place is on the line that counting from the top of the text says it is', () => {
  const SEED = 20261119;
  let seed = SEED;
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
  for (let round = 0; round < 200; round++) {
    // Short lines, empty lines, both kinds of line end, and sometimes no end to the last one.
    const text =
      Array.from(
        { length: next() % 40 },
        () => 'x'.repeat(next() % 5) + (next() % 3 ? '\n' : '\r\n'),
      ).join('') + 'x'.repeat(next() % 3);
    const line = lineNumbers(text);
    for (let at = 0; at <= text.length; at++)
      expect(line(at), `seed ${SEED}, round ${round}, place ${at}`).toBe(
        text.slice(0, at).split('\n').length,
      );
  }
  expect(lineNumbers('')(0)).toBe(1);
});

/** A store in memory that counts what it is asked for. */
function counted() {
  const blobs = new Map<string, Uint8Array>();
  const gets: string[] = [];
  const put = (bytes: Uint8Array) => {
    const digest = createHash('sha256').update(bytes).digest('hex');
    blobs.set(digest, bytes);
    return digest;
  };
  const store = {
    get: async (digest: string) => (gets.push(digest), blobs.get(digest) ?? null),
  } as unknown as BlobStore;
  return { store, gets, put };
}

test('a file read once is answered from memory after that, and a missing one is an error', async () => {
  const { store, gets, put } = counted();
  const a = put(new TextEncoder().encode('\\section{A}\n'));
  const b = put(new TextEncoder().encode('\\section{B}\n'));
  expect(new TextDecoder().decode(await storedFile(store, a))).toBe('\\section{A}\n');
  expect(new TextDecoder().decode(await storedFile(store, a))).toBe('\\section{A}\n');
  expect(gets).toEqual([a]);
  // Another digest is another file, read from the store.
  expect(new TextDecoder().decode(await storedFile(store, b))).toBe('\\section{B}\n');
  expect(gets).toEqual([a, b]);
  // Another store holding the same bytes gets the bytes kept, which are the same.
  const other = counted();
  expect(await storedFile(other.store, a)).toEqual(new TextEncoder().encode('\\section{A}\n'));
  expect(other.gets).toEqual([]);
  // A digest the store does not have is not remembered as missing.
  const none = 'f'.repeat(64);
  await expect(storedFile(store, none)).rejects.toThrow(`blob ${none} is missing`);
  await expect(storedFile(store, none)).rejects.toThrow('is missing');
  expect(gets.filter((d) => d === none)).toHaveLength(2);
});

test('memory keeps at most STORED_MAX bytes, letting go of the file read longest ago', async () => {
  const { store, gets, put } = counted();
  const size = 1024 * 1024;
  const fits = STORED_MAX / size;
  const digests = Array.from({ length: fits + 1 }, (_, i) => put(new Uint8Array(size).fill(i)));
  for (const d of digests.slice(0, fits)) await storedFile(store, d);
  // The first is read again, so the second is now the one read longest ago.
  await storedFile(store, digests[0]);
  expect(gets).toHaveLength(fits);
  await storedFile(store, digests[fits]);
  gets.length = 0;
  await storedFile(store, digests[0]);
  await storedFile(store, digests[2]);
  expect(gets).toEqual([]);
  await storedFile(store, digests[1]);
  expect(gets).toEqual([digests[1]]);
  // A file over STORED_ONE is never kept.
  const big = put(new Uint8Array(STORED_ONE + 1));
  await storedFile(store, big);
  await storedFile(store, big);
  expect(gets.filter((d) => d === big)).toHaveLength(2);
});
