// Mounts the rows in headless Chrome, a fresh browser per run, engines interleaved.
// node web/run.mjs [reps] [rows...]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const REPS = Number(process.argv[2] ?? 5);
const ROWS = process.argv.slice(3).map(Number);
if (ROWS.length === 0) ROWS.push(2000, 5000);
const engines = (process.env.ENGINES ?? 'v1-weakmap,v1-lru,v2').split(',');
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ORIGIN = 'https://bench.test';

const waitForLoad = () => {
  while (os.loadavg()[0] >= Number(process.env.LOAD_MAX ?? 8)) execFileSync('sleep', ['15']);
  return os.loadavg()[0];
};

const runOnce = async (engine, rows) => {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--js-flags=--expose-gc', '--enable-precise-memory-info'],
  });
  const page = await browser.newPage();
  const headers = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
  };
  await page.route(`${ORIGIN}/**`, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/') {
      return route.fulfill({
        headers: { ...headers, 'Content-Type': 'text/html' },
        body: `<!doctype html><div id="root"></div><script type="module" src="/${engine}.js"></script>`,
      });
    }
    return route.fulfill({
      headers: { ...headers, 'Content-Type': 'text/javascript' },
      body: fs.readFileSync(`web/dist${url.pathname}`),
    });
  });

  const cdp = await page.context().newCDPSession(page);
  const events = [];
  cdp.on('Tracing.dataCollected', (e) => events.push(...e.value));
  const done = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.start', {
    categories:
      'toplevel,devtools.timeline,disabled-by-default-devtools.timeline,v8,blink.user_timing',
    transferMode: 'ReportEvents',
  });

  await page.goto(`${ORIGIN}/?rows=${rows}&products=${Math.max(5000, rows)}&updates=100`);
  await page.waitForFunction(() => window.__result, null, { timeout: 600000, polling: 200 });
  const result = await page.evaluate(() => window.__result);

  await cdp.send('Tracing.end');
  await done;
  await browser.close();

  const mark = (name) => events.find((e) => e.name === name && e.cat.includes('blink.user_timing'));
  const start = mark('mount-start');
  const end = mark('mount-end');
  const gc = events.filter(
    (e) =>
      (e.name === 'MinorGC' || e.name === 'MajorGC') &&
      e.ph === 'X' &&
      start &&
      end &&
      e.ts >= start.ts &&
      e.ts < end.ts,
  );
  result.mountGcMs = gc.reduce((sum, e) => sum + e.dur, 0) / 1000;
  // Main-thread busy time in the window: the renderer main thread's top-level tasks.
  // The thread the marks were taken on is the page's main thread.
  const main = start;
  const tasks = events.filter(
    (e) =>
      main &&
      e.pid === main.pid &&
      e.tid === main.tid &&
      e.name === 'RunTask' &&
      e.ph === 'X' &&
      start &&
      end &&
      e.ts >= start.ts &&
      e.ts < end.ts,
  );
  result.mountBusyMs = tasks.reduce((sum, e) => sum + e.dur, 0) / 1000;
  result.mountTasks = tasks.length;
  // During the updates: the longest main-thread task, which is how long input
  // waits at worst, and the busy time per update.
  const us = mark('updates-start');
  const ue = mark('updates-end');
  const updateTasks = events.filter(
    (e) =>
      us &&
      ue &&
      e.pid === us.pid &&
      e.tid === us.tid &&
      e.name === 'RunTask' &&
      e.ph === 'X' &&
      e.ts >= us.ts &&
      e.ts < ue.ts,
  );
  result.updateLongestTaskMs = updateTasks.reduce((max, e) => Math.max(max, e.dur), 0) / 1000;
  result.updateBusyPerUpdateMs = updateTasks.reduce((sum, e) => sum + e.dur, 0) / 1000 / 100;
  // What the longest tasks were spent on: garbage collection inside them.
  result.updateLongTasks = updateTasks
    .sort((x, y) => y.dur - x.dur)
    .slice(0, 3)
    .map((t) => ({
      ms: t.dur / 1000,
      gcMs:
        events
          .filter(
            (e) =>
              (e.name === 'MinorGC' || e.name === 'MajorGC') &&
              e.ph === 'X' &&
              e.pid === t.pid &&
              e.tid === t.tid &&
              e.ts >= t.ts &&
              e.ts < t.ts + t.dur,
          )
          .reduce((sum, e) => sum + e.dur, 0) / 1000,
      at: (t.ts - us.ts) / 1000,
    }));
  return result;
};

const results = [];
for (let rep = 0; rep < REPS; rep++) {
  for (const rows of ROWS) {
    for (let i = 0; i < engines.length; i++) {
      const engine = engines[(i + rep) % engines.length];
      const load = waitForLoad();
      const r = { ...(await runOnce(engine, rows)), rep, load };
      results.push(r);
      console.error(
        `rep ${rep + 1}/${REPS} rows ${rows} ${engine} load ${load.toFixed(1)} mount ${r.mountMs.toFixed(0)}`,
      );
    }
  }
}
fs.writeFileSync(
  process.env.OUT ? `web/${process.env.OUT}.json` : 'web/results.json',
  JSON.stringify(results, null, 2),
);

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const metrics = [
  ['page start to app code, ms', (r) => r.scriptStartMs],
  ['mount to first frame, main-thread busy, ms', (r) => r.mountBusyMs],
  ['mount until settled (wall), ms', (r) => r.mountMs],
  ['  of it inside selectors, ms', (r) => r.mountSelectorMs],
  ['  GC during mount, ms', (r) => r.mountGcMs],
  ['mount to next frame, ms', (r) => r.mountToFrameMs],
  ['heap retained after mount, MB', (r) => r.retainedAfterMountMB],
  ['first 20 updates after mount, median ms', (r) => r.coldUpdateMs.median],
  ['until idle-time tracking is done (wall, 300 ms steps), ms', (r) => r.warmupMs],
  ['update until settled, median ms', (r) => r.updateMs.median],
  ['  of it inside selectors, median ms', (r) => r.updateSelectorMs.median],
  ['update until settled, p95 ms', (r) => r.updateMs.p95],
  ['  main-thread busy per update, ms', (r) => r.updateBusyPerUpdateMs],
  ['  longest main-thread task during updates, ms', (r) => r.updateLongestTaskMs],
  ['heap retained after updates, MB', (r) => r.retainedAfterUpdatesMB],
];
const fmt = (x) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));
let md = `Headless Chrome, a fresh browser per run, median of ${REPS} runs, load average below ${process.env.LOAD_MAX ?? 8}. crossOriginIsolated: ${results.every((r) => r.crossOriginIsolated)}.\n`;
for (const rows of ROWS) {
  md += `\n### ${rows} product rows + ${rows} line rows (${2 * rows + 2} subscribers)\n\n| metric | ${engines.join(' | ')} | ${engines
    .slice(1)
    .map((e) => `${e} vs ${engines[0]}`)
    .join(' | ')} |\n|---|${engines.map(() => '---:').join('|')}|${engines
    .slice(1)
    .map(() => '---:')
    .join('|')}|\n`;
  for (const [name, get] of metrics) {
    const vals = engines.map((e) =>
      median(results.filter((r) => r.rows === rows && r.engine === e).map(get)),
    );
    md += `| ${name} | ${vals.map(fmt).join(' | ')} | ${vals
      .slice(1)
      .map((v) => (vals[0] > 0 ? (v / vals[0]).toFixed(2) + '×' : '—'))
      .join(' | ')} |\n`;
  }
}
fs.writeFileSync(process.env.OUT ? `web/${process.env.OUT}.md` : 'web/summary.md', md);
console.log(md);
