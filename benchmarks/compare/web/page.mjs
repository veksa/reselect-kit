// Runs in the browser: builds the store, mounts the rows, applies updates, reports to window.__result.
const scriptStart = performance.now();
import './size.mjs';
import { engine as E } from 'engine';
import { createElement as h, Profiler } from 'react';
import { createRoot } from 'react-dom/client';
import { makeState, updateState, makeSelectors } from '../graph.mjs';

const q = new URLSearchParams(location.search);
const ROWS = Number(q.get('rows') ?? 2000);
const UPDATES = Number(q.get('updates') ?? 100);
const evalDone = performance.now();

const heap = () => {
  window.gc();
  window.gc();
  return performance.memory.usedJSHeapSize;
};
const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return {
    median: s[Math.floor(s.length / 2)],
    p95: s[Math.min(s.length - 1, Math.floor(0.95 * s.length))],
  };
};

let state = makeState();
const heapState = heap();
const S = makeSelectors(E);

// Time spent inside the selectors the components call (nested ones included).
let selectorMs = 0;
const timed = (sel) =>
  Object.assign(function (...args) {
    const s = performance.now();
    try {
      return sel.apply(this, args);
    } finally {
      selectorMs += performance.now() - s;
    }
  }, sel);
const productView = timed(S.productView);
const lineValue = timed(S.lineValue);
const categoryTotals = timed(S.categoryTotals);
const visibleIds = timed(S.visibleIds);

let lastActivity = 0;
let activity = 0;
const touch = () => {
  activity++;
  lastActivity = performance.now();
};
const listeners = new Set();
const store = {
  getState: () => (touch(), state),
  subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
  dispatch: (a) => a,
  replaceReducer: () => undefined,
};

const { useSelector } = E.kit;
const ProductRow = ({ productId }) => {
  const v = useSelector(productView, { productId });
  return h('div', null, v.name, ' ', v.range);
};
const LineRow = ({ lineId }) => h('span', null, useSelector(lineValue, { lineId }));
const Totals = () => {
  const totals = useSelector(categoryTotals);
  const ids = useSelector(visibleIds);
  return h('p', null, Object.keys(totals).length, ' ', ids.length);
};
const rows = [];
for (let id = 1; id <= ROWS; id++) {
  rows.push(h(ProductRow, { key: `p${id}`, productId: id }));
  rows.push(h(LineRow, { key: `l${id}`, lineId: id }));
}
const App = () =>
  h(Profiler, { id: 'app', onRender: touch }, h(E.Provider, { store }, h(Totals), rows));

const { port1, port2 } = new MessageChannel();
const macrotask = () =>
  new Promise((resolve) => {
    port1.onmessage = () => setTimeout(resolve, 0);
    port2.postMessage(null);
  });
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
const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

const out = {
  engine: E.name,
  rows: ROWS,
  scriptStartMs: scriptStart,
  evalMs: evalDone - scriptStart,
};
const root = createRoot(document.getElementById('root'));

performance.mark('mount-start');
const t0 = performance.now();
selectorMs = 0;
root.render(h(App));
await settle();
out.mountMs = lastActivity - t0;
out.mountSelectorMs = selectorMs;
await nextFrame();
out.mountToFrameMs = performance.now() - t0;
performance.mark('mount-end');
out.retainedAfterMountMB = (heap() - heapState) / 2 ** 20;

const update = async (t) => {
  const next = updateState(state, t);
  const s = performance.now();
  selectorMs = 0;
  state = next;
  for (const l of [...listeners]) l();
  await settle();
  return [lastActivity - s, selectorMs];
};

// Right after mount: what the first updates cost while the kit may still be
// tracking subscribers in idle time.
const coldTimes = [];
for (let t = 1; t <= 20; t++) coldTimes.push((await update(t))[0]);
out.coldUpdateMs = stats(coldTimes);

// Until nothing reads the store for two 300 ms windows in a row: the kit's
// idle-time work, if any, is done.
const warmStart = performance.now();
for (let quiet = 0, seen = activity; quiet < 2;) {
  await new Promise((resolve) => setTimeout(resolve, 300));
  quiet = activity === seen ? quiet + 1 : 0;
  seen = activity;
}
out.warmupMs = performance.now() - warmStart - 600;

const times = [];
const selTimes = [];
performance.mark('updates-start');
for (let t = 21; t <= 20 + UPDATES; t++) {
  const next = updateState(state, t);
  const s = performance.now();
  selectorMs = 0;
  state = next;
  for (const l of [...listeners]) l();
  await settle();
  times.push(lastActivity - s);
  selTimes.push(selectorMs);
}
performance.mark('updates-end');
out.updateMs = stats(times);
out.updateSelectorMs = stats(selTimes);
out.retainedAfterUpdatesMB = (heap() - heapState) / 2 ** 20;
out.crossOriginIsolated = crossOriginIsolated;
// What is on screen against the selectors read on the final state.
{
  const nodes = document.getElementById('root').children;
  let mismatches = 0;
  for (let id = 1; id <= ROWS; id++) {
    const v = S.productView(state, { productId: id });
    if (nodes[1 + (id - 1) * 2].textContent !== `${v.name} ${v.range}`) mismatches++;
    if (nodes[2 + (id - 1) * 2].textContent !== String(S.lineValue(state, { lineId: id })))
      mismatches++;
  }
  out.mismatches = mismatches;
}
window.__result = out;
