// Runs every engine through every scenario in fresh processes, interleaved, and
// writes results.json plus a median summary. node compare.mjs [reps]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

const REPS = Number(process.argv[2] ?? 5);
const MAX_LOAD = 8;
const engines = ['v1-weakmap', 'v1-lru', 'v2'];
const cases = [
  {
    scenario: 'core',
    label: 'core, 5k products / 20k lines',
    env: { PRODUCTS: '5000', UPDATES: '300' },
  },
  {
    scenario: 'core',
    label: 'core, 20k products / 80k lines',
    env: { PRODUCTS: '20000', UPDATES: '100' },
  },
  {
    scenario: 'react',
    label: 'react, 2k product rows + 2k line rows',
    env: { PRODUCTS: '5000', ROWS: '2000', UPDATES: '100' },
  },
];

const waitForLoad = () => {
  while (os.loadavg()[0] >= MAX_LOAD) execFileSync('sleep', ['15']);
  return os.loadavg()[0];
};

const results = [];
for (let rep = 0; rep < REPS; rep++) {
  for (const c of cases) {
    const order = engines.map((_, i) => engines[(i + rep) % engines.length]);
    for (const engine of order) {
      const load = waitForLoad();
      const out = execFileSync(process.execPath, ['--expose-gc', 'run.mjs', engine, c.scenario], {
        env: { ...process.env, NODE_ENV: 'production', EVENTS: '100000', ...c.env },
        encoding: 'utf8',
        maxBuffer: 1 << 24,
      });
      const r = { ...JSON.parse(out.trim().split('\n').pop()), label: c.label, rep, load };
      results.push(r);
      console.error(`rep ${rep + 1}/${REPS} ${c.label} ${engine} load ${load.toFixed(1)}`);
    }
  }
}

fs.writeFileSync('results.json', JSON.stringify(results, null, 2));

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const metrics = {
  core: [
    ['cold pass, ms', (r) => r.coldPassMs],
    ['GC in cold pass, ms', (r) => r.coldGcMs],
    ['heap retained after cold pass, MB', (r) => r.retainedAfterColdMB],
    ['warm pass (same state), ms', (r) => r.warmPassMs],
    ['pass after one update, median ms', (r) => r.updatePassMs.median],
    ['pass after one update, p95 ms', (r) => r.updatePassMs.p95],
    ['GC over all updates, ms', (r) => r.updatesGcMs],
    ['heap retained after updates, MB', (r) => r.retainedAfterUpdatesMB],
    ['peak RSS, MB', (r) => r.maxRssMB],
  ],
  react: [
    ['mount until settled, ms', (r) => r.mountMs],
    ['GC during mount, ms', (r) => r.mountGcMs],
    ['heap retained after mount, MB', (r) => r.retainedAfterMountMB],
    ['update until settled, median ms', (r) => r.updateMs.median],
    ['update until settled, p95 ms', (r) => r.updateMs.p95],
    ['heap retained after updates, MB', (r) => r.retainedAfterUpdatesMB],
    ['peak RSS, MB', (r) => r.maxRssMB],
  ],
};
const fmt = (x) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));
let md = `Median of ${REPS} runs, each in a fresh process, NODE_ENV=production, load average below ${MAX_LOAD}.\n`;
md += `Engines: v1-weakmap = 1.1.4 on reselect/re-reselect defaults; v1-lru = 1.1.4 with lruMemoize + IntervalMapCache; v2 = this checkout.\n`;
for (const c of cases) {
  md += `\n### ${c.label}\n\n| metric | ${engines.join(' | ')} | v2 vs v1-weakmap |\n|---|${engines.map(() => '---:').join('|')}|---:|\n`;
  for (const [name, get] of metrics[c.scenario]) {
    const vals = engines.map((e) =>
      median(results.filter((r) => r.label === c.label && r.engine === e).map(get)),
    );
    const ratio = vals[0] > 0 ? `${(vals[2] / vals[0]).toFixed(2)}×` : '—';
    md += `| ${name} | ${vals.map(fmt).join(' | ')} | ${ratio} |\n`;
  }
}
fs.writeFileSync('summary.md', md);
console.log(md);
