/**
 * Cost baseline for the selector core, on its hottest paths: keyed reads.
 * Run with `yarn bench:core`; compare against `BASELINE.md` on the same machine.
 */
import { bench, describe } from 'vitest';
import { makeSelectors, makeState, PRODUCTS, updateState } from './fixtures';

describe('keyed read, same state (cache hit)', () => {
  const { range } = makeSelectors();
  const state = makeState();
  for (let id = 1; id <= PRODUCTS; id++) range(state, { productId: id });

  bench(`${PRODUCTS} keyed reads, inline props`, () => {
    for (let id = 1; id <= PRODUCTS; id++) range(state, { productId: id });
  });
});

describe('notification pass after one update', () => {
  const { range } = makeSelectors();
  let state = makeState();
  let t = 0;
  for (let id = 1; id <= PRODUCTS; id++) range(state, { productId: id });

  bench(`update + ${PRODUCTS} keyed reads`, () => {
    state = updateState(state, ++t);
    for (let id = 1; id <= PRODUCTS; id++) range(state, { productId: id });
  });
});

describe('chain with a bound keyed selector', () => {
  const { lineOffer } = makeSelectors();
  let state = makeState();
  let t = 0;
  for (let id = 1; id <= PRODUCTS; id++) lineOffer(state, { lineId: id });

  bench(`update + ${PRODUCTS} chain reads`, () => {
    state = updateState(state, ++t);
    for (let id = 1; id <= PRODUCTS; id++) lineOffer(state, { lineId: id });
  });
});
