import { createServer as http } from 'node:http';
import { createServer as tcp, type Server } from 'node:net';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test, vi } from 'vitest';
import { blobStore, sha256 } from './blobs.ts';

/** Collect, now, the memory nothing refers to (the engine's own `gc`). */
setFlagsFromString('--expose-gc');
const collect = runInNewContext('gc') as () => void;

const servers: Server[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const s of servers.splice(0)) s.close();
});
const store = (port: number) =>
  blobStore({
    S3_ENDPOINT: `http://127.0.0.1:${port}`,
    S3_BUCKET: 'b',
    S3_ACCESS_KEY: 'k',
    S3_SECRET_KEY: 's',
  });
const listen = (s: Server, port = 0) =>
  new Promise<number>((r) => {
    servers.push(s);
    s.listen(port, '127.0.0.1', () => r((s.address() as AddressInfo).port));
  });

test('the client is path-style by default and virtual-hosted when S3_PATH_STYLE says false', async () => {
  const base = {
    S3_ENDPOINT: 'https://store.example.com/',
    S3_PUBLIC_ENDPOINT: 'https://public.example.com',
    S3_BUCKET: 'b',
    S3_ACCESS_KEY: 'k',
    S3_SECRET_KEY: 's',
  };
  const digest = sha256(new Uint8Array([1]));
  const link = (env: Record<string, string>) =>
    blobStore({ ...base, ...env }).link(digest, { type: 'application/pdf', disposition: 'inline' });
  const upload = (env: Record<string, string>) =>
    blobStore({ ...base, ...env }).uploadUrl(
      '0'.repeat(8) + '-0000-0000-0000-' + '0'.repeat(12),
      5,
    );
  const key = `sha256/${digest.slice(0, 2)}/${digest}`;
  const fetched: string[] = [];
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    fetched.push(String(input instanceof Request ? input.url : input));
    return new Response(null, { status: 200, headers: { 'content-length': '1' } });
  });
  try {
    // Unset and "true" are the same, and are what every existing setup has.
    expect(new URL(await link({})).href.startsWith(`https://public.example.com/b/${key}?`)).toBe(
      true,
    );
    expect(new URL(await link({ S3_PATH_STYLE: 'true' })).pathname).toBe(`/b/${key}`);
    expect(new URL((await upload({})).url).pathname).toMatch(/^\/b\/tmp\//);
    expect(new URL(await link({ S3_PATH_STYLE: 'false' })).origin).toBe(
      'https://b.public.example.com',
    );
    expect(new URL(await link({ S3_PATH_STYLE: 'false' })).pathname).toBe(`/${key}`);
    expect(new URL((await upload({ S3_PATH_STYLE: 'false' })).url).pathname).toMatch(/^\/tmp\//);
    // What the process itself asks for goes to the same style.
    await blobStore({ ...base }).size(digest);
    await blobStore({ ...base, S3_PATH_STYLE: 'false' }).size(digest);
    expect(fetched).toContain(`https://store.example.com/b/${key}`);
    expect(fetched).toContain(`https://b.store.example.com/${key}`);
    expect(() => blobStore({ ...base, S3_PATH_STYLE: 'maybe' })).toThrow('S3_PATH_STYLE');
  } finally {
    spy.mockRestore();
  }
});

test('a PDF keeps its private cache entry across opens, then gets a new signed address', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const digest = sha256(new Uint8Array([1]));
  const pdf = { type: 'application/pdf', disposition: 'inline; filename="Paper.pdf"' };
  const link = () => store(8333).link(digest, pdf);
  vi.setSystemTime('2026-12-16T23:58:01Z');
  const first = await link();
  vi.setSystemTime('2026-12-16T23:59:59Z');
  expect(await link()).toBe(first);
  const params = new URL(first).searchParams;
  expect(params.get('response-cache-control')).toBe('private, max-age=31536000, immutable');
  expect(params.get('X-Amz-Expires')).toBe('300');
  vi.setSystemTime('2026-12-17T00:00:00Z');
  expect(await link()).not.toBe(first);
});

test('a store that was not there once is asked again, not remembered as failed', async () => {
  // A port nobody listens on.
  const probe = tcp();
  const port = await listen(probe);
  await new Promise((r) => probe.close(r));
  const s = store(port);
  const bytes = new Uint8Array([1, 2, 3]);
  await expect(s.put(bytes)).rejects.toThrow();
  await listen(http((_, res) => void res.end()) as unknown as Server, port);
  expect(await s.put(bytes)).toBe(sha256(bytes));
});

test('a store that accepts and never answers is given up on after 10 seconds', async () => {
  const port = await listen(tcp(() => {}));
  const s = store(port);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const asked = expect(s.size(sha256(new Uint8Array([1])))).rejects.toMatchObject({
    code: 'unavailable',
  });
  await vi.advanceTimersByTimeAsync(10_001);
  await asked;
});

// The limit was an abort signal handed to the signing library, which makes a request object of
// its own for it and lets go of that object once the request is sent. The platform's fetch
// follows a signal through such an object only while the object lives: once the collector had
// taken it (soon, on a busy server), the abort went nowhere and the caller waited for fetch's
// own limit, five minutes. An export of a paper then hung for 300 s after the store had stopped
// answering for a moment, and so did whatever else was waiting for the store.
test('a store that takes a file and never answers is given up on after 10 seconds', async () => {
  // It answers for the bucket, takes the file's bytes, and says nothing more.
  const port = await listen(
    http((req, res) => {
      req.resume();
      if (req.url === '/b') res.end();
    }) as unknown as Server,
  );
  const s = store(port);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // Several, one after another: whether the abort was lost depended on when memory was collected.
  for (let n = 0; n < 6; n++) {
    let answer = 'not given up on';
    const asked = s.put(new Uint8Array(4000).fill(n)).then(
      () => (answer = 'stored'),
      (err) => (answer = err.code),
    );
    // The bucket is answered for and the file is on its way (real time); then the clock passes
    // 10 s, and the request is given a real second to end.
    const turns = async (ms: number) => {
      for (const t = Date.now(); Date.now() - t < ms;) await new Promise((r) => setImmediate(r));
    };
    await turns(50);
    // What a busy server does within ten seconds: memory nothing refers to is collected.
    collect();
    await turns(10);
    await vi.advanceTimersByTimeAsync(10_100);
    for (const t = Date.now(); answer === 'not given up on' && Date.now() - t < 1000;)
      await turns(10);
    expect(answer).toBe('unavailable');
    await asked;
  }
});

test('a body of unknown length that keeps coming is not cut off after 10 seconds', async () => {
  const bytes = new Uint8Array([1, 2, 3, 4]);
  let more!: () => void;
  const later = new Promise<void>((r) => (more = r));
  let sent!: () => void;
  const first = new Promise<void>((r) => (sent = r));
  // Chunked: no content-length. The second half comes only once the test says so.
  const port = await listen(
    http(async (_, res) => {
      res.write(bytes.slice(0, 2), () => sent());
      await later;
      res.end(bytes.slice(2));
    }) as unknown as Server,
  );
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const got = store(port).get(sha256(bytes));
  await first;
  // Let the first half reach the reader, in real time, before the clock moves.
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  await vi.advanceTimersByTimeAsync(15_000);
  more();
  expect(await got).toEqual(bytes);
});

test('no timer is left running once a read or a HEAD has finished', async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const port = await listen(
    http((_, res) => {
      res.setHeader('content-length', bytes.length);
      res.end(bytes);
    }) as unknown as Server,
  );
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const s = store(port);
  expect(await s.size(sha256(bytes))).toBe(3);
  expect(vi.getTimerCount()).toBe(0);
  expect(await s.get(sha256(bytes))).toEqual(bytes);
  expect(vi.getTimerCount()).toBe(0);
});
