import { execFileSync } from 'node:child_process';
import { expect, test } from 'vitest';
import { blobSha } from './gitobject.ts';

const gitHashObject = (bytes: Uint8Array) =>
  execFileSync('git', ['hash-object', '--no-filters', '--stdin'], { input: bytes })
    .toString()
    .trim();

const bytes = (...b: number[]) => Uint8Array.from(b);
const FIXTURES: Record<string, Uint8Array> = {
  empty: new Uint8Array(),
  text: new TextEncoder().encode('\\section{Intro}\nHello.\n'),
  crlf: new TextEncoder().encode('line one\r\nline two\r\n'),
  bom: new TextEncoder().encode('\uFEFF\\documentclass{article}\n'),
  latin1: bytes(0x63, 0x61, 0x66, 0xe9, 0x0a), // "café\n" in Latin-1: not UTF-8
  binary: bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0xff, 0x00),
  nul: bytes(0, 0, 0),
};

test('the empty blob has the id every Git gives it', () => {
  expect(blobSha(new Uint8Array())).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
});

test.each(Object.entries(FIXTURES))(
  'the blob id of %s equals git hash-object, byte for byte',
  (_, b) => {
    expect(blobSha(b)).toBe(gitHashObject(b));
  },
);

test('a line ending or a BOM is a different blob: nothing is normalised', () => {
  const lf = new TextEncoder().encode('line one\nline two\n');
  expect(blobSha(lf)).not.toBe(blobSha(FIXTURES.crlf));
  expect(blobSha(FIXTURES.bom)).not.toBe(
    blobSha(new TextEncoder().encode('\\documentclass{article}\n')),
  );
});
