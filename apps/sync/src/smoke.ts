// The smoke test of a deployed stack (infra/prod/smoke.sh runs it). Everything goes through the
// public addresses, as a browser's requests do: ask for a sign-in link and follow it from the
// mail, press the button, put a small synthetic paper in the store by a signed address, import
// it, open its file on the sync server and type, build it, and read the PDF.
//   node src/smoke.ts --mailpit http://mail:8025   reads the link from a Mailpit (a trial stack)
//   node src/smoke.ts --email you@example.org      sends it for real; paste the link when asked
// It reads BETTER_AUTH_URL and SYNC_URL, the addresses the stack gives browsers. It leaves a
// paper called "Smoke test" in that account.
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { writeZip } from '@paperweave/server';
import { closeAll, connect, saved, until } from './testing.ts';

const { values: args } = parseArgs({
  options: { mailpit: { type: 'string' }, email: { type: 'string' } },
});
const APP = new URL(process.env.BETTER_AUTH_URL ?? '').origin;
const SYNC = process.env.SYNC_URL ?? '';
const t0 = performance.now();
const say = (step: string, what: unknown) =>
  console.log(
    `[${String(Math.round(performance.now() - t0)).padStart(6)} ms] ${step}: ${typeof what === 'string' ? what : JSON.stringify(what)}`,
  );
const fail = (why: string): never => {
  console.log(`SMOKE FAILED: ${why}`);
  closeAll();
  process.exit(1);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cookies = new Map<string, string>();
const keep = (res: Response) => {
  for (const c of res.headers.getSetCookie()) {
    const kv = c.split(';')[0];
    cookies.set(kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1));
  }
  return res;
};
const cookie = () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
const mine = () => ({ origin: APP, cookie: cookie() });

// 1. Up, and reaching its database; the page carries HSTS and the policy for the public names.
let r = await fetch(`${APP}/api/auth/ok`);
say('1 GET /api/auth/ok', `${r.status} ${await r.text()}`);
if (r.status !== 200) fail('the web app is not answering, or cannot reach its database');
r = await fetch(`${APP}/sign-in`);
await r.text();
const connectSrc = (r.headers.get('content-security-policy') ?? '').match(/connect-src[^;]*/)?.[0];
say('2 GET /sign-in', {
  status: r.status,
  hsts: r.headers.get('strict-transport-security'),
  connectSrc,
});
if (!r.headers.get('strict-transport-security')) fail('no HSTS header: is Caddy in front?');
if (!connectSrc?.includes(new URL(SYNC).origin)) fail('the page does not allow the sync server');

// 2. Sign in by the emailed link.
const email = args.email ?? `smoke-${Date.now()}@example.invalid`;
r = await fetch(`${APP}/api/auth/sign-in/magic-link`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: APP },
  body: JSON.stringify({
    email,
    callbackURL: '/projects',
    errorCallbackURL: '/sign-in?next=%2Fprojects',
  }),
});
say('3 ask for a sign-in link', `${r.status} ${(await r.text()).slice(0, 60)}`);
if (r.status !== 200) fail('the sign-in link was not sent: is SMTP_URL right?');
let link = '';
if (args.mailpit) {
  for (let i = 0; i < 120 && !link; i++) {
    const found = (await (
      await fetch(`${args.mailpit}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
    ).json()) as { messages?: { ID: string }[] };
    const id = found.messages?.[0]?.ID;
    if (!id) await sleep(250);
    else
      link =
        (
          (await (await fetch(`${args.mailpit}/api/v1/message/${id}`)).json()) as { Text: string }
        ).Text.match(/https?:\/\/\S+/)?.[0] ?? '';
  }
} else {
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  link = (await ask.question(`Paste the link from the mail sent to ${email}: `)).trim();
  ask.close();
}
say('4 the mail', { link_goes_to: link && new URL(link).origin + new URL(link).pathname });
if (!link.startsWith(`${APP}/`))
  fail(`no sign-in link to ${APP} in the mail: is ${email} on SIGNUP_ALLOW?`);
r = keep(await fetch(link, { redirect: 'manual' }));
const form = (await r.text()).match(/<form[\s\S]*?<\/form>/)?.[0] ?? '';
const unescape = (s: string) =>
  s.replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&amp;', '&');
const body = new FormData();
for (const [input] of form.matchAll(/<input[^>]*>/g)) {
  const name = input.match(/name="([^"]*)"/)?.[1];
  if (name) body.append(name, unescape(input.match(/value="([^"]*)"/)?.[1] ?? ''));
}
// The confirm button is a Server Action, posted as the page's own form is.
r = keep(await fetch(link, { method: 'POST', body, redirect: 'manual', headers: mine() }));
await r.text();
say('5 pressed "Sign in"', {
  status: r.status,
  location: r.headers.get('location'),
  cookies: [...cookies.keys()],
});
r = await fetch(`${APP}/projects`, { headers: { cookie: cookie() }, redirect: 'manual' });
await r.text();
say('6 GET /projects', r.status);
if (r.status !== 200) fail('not signed in');

// 3. Import a paper as the browser does: an upload address from the app, the ZIP put straight
//    into the store at its public name, then the import.
const tex = `\\documentclass{article}\n\\begin{document}\nHello from the smoke test.\n\\end{document}\n`;
const zip = await writeZip([{ path: 'main.tex', bytes: Buffer.from(tex) }]);
r = await fetch(`${APP}/api/uploads`, {
  method: 'POST',
  headers: { ...mine(), 'content-type': 'application/json' },
  body: JSON.stringify({ kind: 'zip', size: zip.length }),
});
const up = (await r.json()) as { key?: string; url?: string };
say('7 POST /api/uploads', { status: r.status, put_to: up.url && new URL(up.url).origin });
if (!up.url || !up.key) fail('no upload address');
r = await fetch(up.url!, {
  method: 'OPTIONS',
  headers: { origin: APP, 'access-control-request-method': 'PUT' },
});
say('8 the store allows the app', `${r.status} ${r.headers.get('access-control-allow-origin')}`);
if (r.headers.get('access-control-allow-origin') !== APP)
  fail('the store does not allow uploads from the app');
r = await fetch(new URL(up.url!).origin + '/paperweave/', {});
await r.text();
say('9 the store refuses an unsigned request', r.status);
if (r.status !== 403) fail('the store answers requests nobody signed');
r = await fetch(up.url!, { method: 'PUT', body: Buffer.from(zip), headers: { origin: APP } });
await r.text();
say('10 PUT the paper to the store', r.status);
if (r.status !== 200) fail('the upload was refused');
const imp = new FormData();
imp.append('key', up.key!);
imp.append('name', 'Smoke test.zip');
r = await fetch(`${APP}/api/projects/import`, {
  method: 'POST',
  body: imp,
  redirect: 'manual',
  headers: mine(),
});
const project =
  (r.headers.get('location') ?? '').match(/\/projects\/([0-9a-f-]{36})/)?.[1] ??
  fail('not imported');
r = await fetch(`${APP}/projects/${project}`, { headers: { cookie: cookie() } });
const file =
  (await r.text()).match(new RegExp(`/projects/${project}/files/([0-9a-f-]{36})`))?.[1] ??
  fail('no file on the paper');
say('11 the paper opens', { status: r.status, file: true });

// 4. Open the file on the sync server and type, with a ticket from the app.
const ticket = async () =>
  (
    (await (
      await fetch(`${APP}/api/sync-ticket?file=${file}`, { headers: { cookie: cookie() } })
    ).json()) as {
      ticket: string;
    }
  ).ticket;
const c = connect('', { id: '' }, file, SYNC, ticket as unknown as () => string);
await until('the editor to be in step with the sync server', () => c.provider.synced, 30_000).catch(
  (e: Error) => fail(e.message),
);
if (!c.text.toString().includes('Hello from the smoke test'))
  fail('the file opened without its text');
c.text.insert(c.text.toString().indexOf('\\end{document}'), 'Typed through the proxy.\n');
await saved(c).catch((e: Error) => fail(e.message));
say('12 the file, over a WebSocket', 'in step, typed, saved');

// 5. Build, and read the PDF.
r = await fetch(`${APP}/projects/${project}/builds`, { method: 'POST', headers: mine() });
const asked = (await r.json()) as { id?: string };
if (!asked.id) fail(`no build (${r.status})`);
let status = 'queued';
const tb = performance.now();
while (performance.now() - tb < 180_000 && (status === 'queued' || status === 'running')) {
  await sleep(500);
  const list = (await (
    await fetch(`${APP}/projects/${project}/builds`, { headers: { cookie: cookie() } })
  ).json()) as unknown;
  const all = (Array.isArray(list) ? list : Object.values(list as object).flat()) as {
    id?: string;
    status?: string;
  }[];
  status = all.find((b) => b?.id === asked.id)?.status ?? status;
}
say('13 the build', { status, seconds: Math.round((performance.now() - tb) / 100) / 10 });
if (status !== 'succeeded') fail('the build did not succeed (docker compose logs workers)');
r = await fetch(`${APP}/projects/${project}/builds/${asked.id}/pdf`, {
  headers: { cookie: cookie() },
  redirect: 'manual',
});
if (r.status === 303) r = await fetch(r.headers.get('location')!);
const pdf = Buffer.from(await r.arrayBuffer());
say('14 the PDF', {
  status: r.status,
  bytes: pdf.length,
  starts: pdf.subarray(0, 5).toString('latin1'),
});
if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') fail('no PDF');
closeAll();
console.log(`SMOKE PASSED in ${Math.round(performance.now() - t0)} ms`);
process.exit(0);
