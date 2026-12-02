import { bench, describe } from 'vitest';
import { createSelector } from '../core/createSelector';
import { createCachedSelector } from '../core/createCachedSelector';
import { createChainSelector } from '../createChainSelector';
import { createBoundSelector } from '../createBoundSelector';
import { createPropSelector } from '../createPropSelector';

type Line = { id: number; product: string; qty: number; price: number };

type State = {
  lines: Record<number, Line>;
  rates: Record<string, number>;
};

const LINES = 50;
const LEVELS = 10;

const products = ['EUR', 'GBP', 'JPY', 'CHF', 'AUD'];

const state: State = {
  lines: Object.fromEntries(
    Array.from({ length: LINES }, (_, index) => [
      index,
      {
        id: index,
        product: products[index % products.length],
        qty: index + 1,
        price: index * 1.5,
      },
    ]),
  ),
  rates: Object.fromEntries(products.map((product, index) => [product, 1 + index / 10])),
};

const ids = Array.from({ length: LINES }, (_, index) => index);

// The base as a plain selector: nothing in the graph is keyed, so every level's
// key is the default one.
const lineSelector = (state: State, props: { id: number }) => state.lines[props.id];

// The base as a cached selector: every level's key is the line id.
const cachedLineSelector = createCachedSelector(
  [(state: State) => state.lines, createPropSelector<{ id: number }>().id()],
  (lines, id) => lines[id],
)({
  keySelector: createPropSelector<{ id: number }>().id(),
});

const rateSelector = createCachedSelector(
  [(state: State) => state.rates, (_state: State, props: { product: string }) => props.product],
  (rates, product) => rates[product],
)({
  keySelector: (_state: State, props: { product: string }) => props.product,
});

// `map` only transforms a value, so no level of the chain introduces a key.
const withMapLevels = (base: unknown) => {
  let chain: any = createChainSelector(base as never);

  for (let level = 0; level < LEVELS; level++) {
    chain = chain.map((value: any) => ({ value, level }));
  }

  return chain.build();
};

type Carrier = { line: Line; total: number };

// The join shape: half the levels pull in another keyed selector, the value
// carried through the chain keeps the same shape at every level.
const withJoinLevels = (base: unknown) => {
  let chain: any = createChainSelector(base as never).map(
    (line: unknown): Carrier => ({ line: line as Line, total: 0 }),
  );

  for (let level = 0; level < LEVELS; level++) {
    chain =
      level % 2 === 0
        ? chain.chain((carrier: Carrier) => {
            const bound = createBoundSelector(rateSelector, { product: carrier.line.product });

            return createSelector([bound], (rate: number) => ({
              ...carrier,
              total: carrier.total + rate,
            }));
          })
        : chain.map((carrier: Carrier) => ({ ...carrier, total: carrier.total + level }));
  }

  return chain.build();
};

const mapOverPlain = withMapLevels(lineSelector);
const mapOverCached = withMapLevels(cachedLineSelector);
const joinOverCached = withJoinLevels(cachedLineSelector);

const readAll = (selector: any) => {
  for (let index = 0; index < LINES; index++) {
    selector(state, { id: ids[index] });
  }
};

// Steady state: every line is read again and again, so every level should be
// a cache hit. What is left is the per-level bookkeeping.
describe(`${LINES} lines x ${LEVELS} levels`, () => {
  bench('map levels, plain base', () => {
    readAll(mapOverPlain);
  });

  bench('map levels, cached base', () => {
    readAll(mapOverCached);
  });

  bench('join levels, cached base', () => {
    readAll(joinOverCached);
  });
});
