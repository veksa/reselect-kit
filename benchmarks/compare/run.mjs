// One measurement in a fresh process: node --expose-gc run.mjs <engine> <scenario>. Prints one JSON line.
import { performance, PerformanceObserver } from 'node:perf_hooks';

// Garbage collection inside a phase: entries whose start falls in its window.
const gcEntries = [];
new PerformanceObserver((list) => gcEntries.push(...list.getEntries())).observe({
  entryTypes: ['gc'],
});
let flushed = false;
const gcIn = async (from, to) => {
  if (!flushed) await new Promise((resolve) => setTimeout(resolve, 20));
  return gcEntries
    .filter((e) => e.startTime >= from && e.startTime < to)
    .reduce((sum, e) => sum + e.duration, 0);
};

const [engineName, scenario] = process.argv.slice(2);
const heap = () => {
  global.gc();
  global.gc();
  return process.memoryUsage().heapUsed;
};
const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return {
    median: q(0.5),
    p95: q(0.95),
    max: s[s.length - 1],
    total: s.reduce((a, b) => a + b, 0),
  };
};
const out = { engine: engineName, scenario };

if (scenario === 'react') {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
}

const { SIZE, makeState, updateState, makeSelectors, readAll } = await import('./graph.mjs');
let state = makeState();
const heapState = heap();

let t0 = performance.now();
const { loadEngine } = await import('./engines.mjs');
const E = await loadEngine(engineName);
out.importMs = performance.now() - t0;

t0 = performance.now();
const S = makeSelectors(E);
out.buildMs = performance.now() - t0;

if (scenario === 'core') {
  t0 = performance.now();
  readAll(S, state);
  out.coldPassMs = performance.now() - t0;
  out.coldGcMs = await gcIn(t0, t0 + out.coldPassMs);
  out.retainedAfterColdMB = (heap() - heapState) / 2 ** 20;

  t0 = performance.now();
  readAll(S, state);
  out.warmPassMs = performance.now() - t0;

  const UPDATES = Number(process.env.UPDATES ?? 300);
  const times = [];
  const windows = [];
  for (let t = 1; t <= UPDATES; t++) {
    state = updateState(state, t);
    const s = performance.now();
    readAll(S, state);
    const e = performance.now();
    times.push(e - s);
    windows.push([s, e]);
  }
  out.updatePassMs = stats(times);
  let gcUpdates = 0;
  for (const [s, e] of windows) gcUpdates += await gcIn(s, e);
  out.updatesGcMs = gcUpdates;
  out.retainedAfterUpdatesMB = (heap() - heapState) / 2 ** 20;
}

if (scenario === 'react') {
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { flushSync } = await import('react-dom');
  const h = React.createElement;
  const ROWS = Number(process.env.ROWS ?? 2000);

  // Activity: every read of the store by a subscriber and every React commit
  // stamps the clock, so an update is timed until the UI has settled even when
  // the bindings defer their notifications.
  let lastActivity = 0;
  let activity = 0;
  const touch = () => {
    activity++;
    lastActivity = performance.now();
  };
  let listeners = new Set();
  const store = {
    getState: () => (touch(), state),
    subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
    dispatch: (a) => a,
    replaceReducer: () => undefined,
  };
  const set = (next) => {
    state = next;
    for (const l of [...listeners]) l();
  };

  const { useSelector } = E.kit;
  const ProductRow = ({ productId }) => {
    const v = useSelector(S.productView, { productId });
    return h('div', null, v.name, ' ', v.range);
  };
  const LineRow = ({ lineId }) => {
    const v = useSelector(S.lineValue, { lineId });
    return h('span', null, v);
  };
  const Totals = () => {
    const totals = useSelector(S.categoryTotals);
    const ids = useSelector(S.visibleIds);
    return h('p', null, Object.keys(totals).length, ' ', ids.length);
  };
  const rows = [];
  for (let id = 1; id <= ROWS; id++) {
    rows.push(h(ProductRow, { key: `p${id}`, productId: id }));
    rows.push(h(LineRow, { key: `l${id}`, lineId: id }));
  }
  const App = () =>
    h(React.Profiler, { id: 'app', onRender: touch }, h(E.Provider, { store }, h(Totals), rows));
  const { port1, port2 } = new MessageChannel();
  const macrotask = () =>
    new Promise((resolve) => {
      port1.onmessage = () => setTimeout(resolve, 0);
      port2.postMessage(null);
    });
  // Settled: two rounds of the event loop with no store read and no commit.
  const settle = async () => {
    let seen = -1;
    let quiet = 0;
    while (quiet < 2) {
      await macrotask();
      if (activity === seen) quiet++;
      else {
        quiet = 0;
        seen = activity;
      }
    }
  };

  const root = createRoot(document.getElementById('root'));
  t0 = performance.now();
  flushSync(() => root.render(h(App)));
  out.mountSyncMs = performance.now() - t0;
  await settle();
  out.mountMs = lastActivity - t0;
  out.mountGcMs = await gcIn(t0, lastActivity);
  out.retainedAfterMountMB = (heap() - heapState) / 2 ** 20;

  const UPDATES = Number(process.env.UPDATES ?? 100);
  const times = [];
  for (let t = 1; t <= UPDATES; t++) {
    const next = updateState(state, t);
    const s = performance.now();
    set(next);
    await settle();
    times.push(lastActivity - s);
  }
  out.updateMs = stats(times);
  port1.close();
  out.retainedAfterUpdatesMB = (heap() - heapState) / 2 ** 20;
  root.unmount();
}

out.maxRssMB = process.resourceUsage().maxRSS / 1024;
out.size = SIZE;
console.log(JSON.stringify(out));
process.exit(0);
