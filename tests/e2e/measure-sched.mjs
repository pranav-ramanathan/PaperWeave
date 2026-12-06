// Measuring only (never merged). Samples, every 2 ms, the kernel's own account of each renderer's
// main thread (/proc/<pid>/schedstat: ns on a CPU, ns runnable but waiting for one) and of the
// machine (/proc/stat: per-CPU busy and steal), and every 100 ms which processes used the CPUs.
// Timestamps are CLOCK_MONOTONIC in µs, the clock of a Chrome trace's `ts`.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
const out = process.argv[2];
const now = () => Number(process.hrtime.bigint() / 1000n);
let pids = [];
const scan = () => {
  pids = [];
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      if (readFileSync(`/proc/${d}/cmdline`, 'utf8').includes('--type=renderer')) pids.push(Number(d));
    } catch {}
  }
};
const samples = []; // [t, [pid, cpuNs, waitNs]..., cpuLine]
const stacks = []; // [t, pid, state, kernel stack] when it changes (needs root)
const lastStack = {};
const hogs = []; // [t, {pid: [comm, ticks]}]
let lastScan = 0, lastHog = 0;
const tick = () => {
  const t = now();
  if (t - lastScan > 500_000) { scan(); lastScan = t; }
  const row = [t];
  for (const p of pids) {
    try {
      const [cpu, wait] = readFileSync(`/proc/${p}/task/${p}/schedstat`, 'utf8').split(' ');
      const st = readFileSync(`/proc/${p}/task/${p}/stat`, 'utf8');
      const f = st.slice(st.lastIndexOf(')') + 2).split(' ');
      row.push([p, Number(cpu), Number(wait), Number(f[7]), Number(f[9])]);
      try {
        const k = f[0] + ' ' + readFileSync(`/proc/${p}/task/${p}/stack`, 'utf8').replace(/\[<[0-9a-f]+>\] /g, '').replace(/\+0x[0-9a-f]+\/0x[0-9a-f]+/g, '').trim().split('\n').slice(0, 14).join(' < ');
        if (lastStack[p] !== k) { lastStack[p] = k; stacks.push([t, p, k]); }
      } catch {}
    } catch {}
  }
  // cpu  user nice system idle iowait irq softirq steal
  const stat = readFileSync('/proc/stat', 'utf8').split('\n', 1)[0].trim().split(/\s+/).slice(1, 9).map(Number);
  row.push(stat);
  samples.push(row);
  if (t - lastHog > 100_000) {
    lastHog = t;
    const m = {};
    for (const d of readdirSync('/proc')) {
      if (!/^\d+$/.test(d)) continue;
      try {
        const s = readFileSync(`/proc/${d}/stat`, 'utf8');
        const close = s.lastIndexOf(')');
        const f = s.slice(close + 2).split(' ');
        m[d] = [s.slice(s.indexOf('(') + 1, close), Number(f[11]) + Number(f[12])];
      } catch {}
    }
    const mem = readFileSync('/proc/meminfo', 'utf8');
    hogs.push([t, m, [Number(/Dirty:\s+(\d+)/.exec(mem)?.[1]), Number(/Writeback:\s+(\d+)/.exec(mem)?.[1])]]);
  }
};
const done = () => {
  clearInterval(timer);
  writeFileSync(out, JSON.stringify({ samples, hogs, stacks }));
  process.exit(0);
};
const timer = setInterval(() => {
  tick();
  if (samples.length % 50 === 0 && existsSync(out + '.stop')) done();
}, 2);
process.on('SIGTERM', done);
