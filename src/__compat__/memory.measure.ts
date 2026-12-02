/**
 * Retained heap per cache key for the shared selector graph. Run with
 * `yarn measure:memory` (it needs `--expose-gc`, which its config passes).
 */
import { makeSelectors, makeState, PRODUCTS } from './fixtures';

const gc = (globalThis as { gc?: () => void }).gc;

const settle = () => {
  for (let i = 0; i < 5; i++) gc?.();
  return process.memoryUsage().heapUsed;
};

const measure = (name: string, build: () => unknown) => {
  const samples: number[] = [];
  for (let run = 0; run < 5; run++) {
    const before = settle();
    const kept = build();
    const after = settle();
    samples.push(after - before);
    // Keep the graph alive until after the second reading.
    if (kept === undefined) throw new Error('unreachable');
  }
  samples.sort((a, b) => a - b);
  const median = samples[Math.floor(samples.length / 2)];
  console.log(
    `${name}: ${(median / 1024).toFixed(0)} KiB total, ${(median / PRODUCTS).toFixed(0)} B per key`,
  );
};

test('retained heap per key', () => {
  expect(gc).toBeTypeOf('function');
  const state = makeState();

  measure(`range + offer, ${PRODUCTS} keys`, () => {
    const selectors = makeSelectors();
    for (let id = 1; id <= PRODUCTS; id++) selectors.range(state, { productId: id });
    return selectors;
  });

  measure(`chain -> bound range, ${PRODUCTS} keys`, () => {
    const selectors = makeSelectors();
    for (let id = 1; id <= PRODUCTS; id++) selectors.lineOffer(state, { lineId: id });
    return selectors;
  });
});
