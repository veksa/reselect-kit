/**
 * Behaviour baseline for the selector core.
 *
 * The scenarios cover the ways the kit's selectors are combined:
 * keyed cached selectors with composed keys, chains with bound selectors,
 * structured and sequence selectors, decimal results compared by value, and
 * the hooks under a stream of updates. Everything observable — results,
 * reference identity, recomputation counts, render counts — is recorded and
 * compared against `__baseline__/patterns.json`, which was produced with the
 * reselect + re-reselect core. A change to the core must either reproduce it
 * or update it on purpose, with the reason in the commit.
 */
import { ComponentProps, createElement, Profiler, ProfilerOnRenderCallback } from 'react';
import { act, render } from '@testing-library/react';
import { createStore } from 'redux';
import { createSelector } from '../core/createSelector';
import { createAdaptedSelector } from '../createAdaptedSelector';
import { createBoundSelector } from '../createBoundSelector';
import { createCachedSequenceSelector } from '../createCachedSequenceSelector';
import { createCachedStructuredSelector } from '../createCachedStructuredSelector';
import { createChainSelector } from '../createChainSelector';
import { createEmptySelector } from '../createEmptySelector';
import { createPathSelector } from '../createPathSelector';
import { createPropSelector } from '../createPropSelector';
import { stringComposeKeySelectors } from '../keys/stringComposeKeySelectors';
import { useSelector } from '../_hooks/useSelector';
import { useSelectors } from '../_hooks/useSelectors';
import {
  createCachedSelector,
  createDefaultCachedSelectorOptions,
  Decimal,
  defaultChainSelectorOptions,
  Provider,
} from './core';

type Offer = { low: Decimal; high: Decimal; ts: number };
type ProductInfo = { name: string; digits: number };
type Line = { productId: number; quantity: number };
type State = {
  offers: Record<number, Offer>;
  products: Record<number, ProductInfo>;
  lines: Record<number, Line>;
  ui: { theme: string };
};

type Action =
  | { type: 'update'; productId: number; low: string; ts: number }
  | { type: 'theme' }
  | { type: 'quantity'; lineId: number; quantity: number };

const makeState = (productCount = 2): State => {
  const offers: State['offers'] = {};
  const products: State['products'] = {};
  for (let id = 1; id <= productCount; id++) {
    offers[id] = { low: new Decimal(`${id}.1000`), high: new Decimal(`${id}.1002`), ts: 0 };
    products[id] = { name: `S${id}`, digits: 4 };
  }
  return {
    offers,
    products,
    lines: { 10: { productId: 1, quantity: 2 }, 11: { productId: 2, quantity: 1 } },
    ui: { theme: 'dark' },
  };
};

const reducer = (state: State = makeState(), action: Action): State => {
  switch (action.type) {
    case 'update':
      return {
        ...state,
        offers: {
          ...state.offers,
          [action.productId]: {
            ...state.offers[action.productId],
            low: new Decimal(action.low),
            ts: action.ts,
          },
        },
      };
    case 'theme':
      return { ...state, ui: { theme: state.ui.theme === 'dark' ? 'light' : 'dark' } };
    case 'quantity':
      return {
        ...state,
        lines: {
          ...state.lines,
          [action.lineId]: { ...state.lines[action.lineId], quantity: action.quantity },
        },
      };
    default:
      return state;
  }
};

const update = (state: State, productId: number, low: string, ts: number) =>
  reducer(state, { type: 'update', productId, low, ts });

/** A small deterministic PRNG, so the update stream is the same on every run. */
const prng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

const record: Record<string, unknown> = {};
const rec = (name: string, value: unknown) => {
  record[name] = value;
};
const str = (value: unknown): unknown =>
  value instanceof Decimal
    ? `D(${value.value})`
    : Array.isArray(value)
      ? value.map(str)
      : value && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, str(v)]))
        : value;

const productProp = createPropSelector<{ productId: number }>().productId();
const lineProp = createPropSelector<{ lineId: number }>().lineId();

const offerSelector = createCachedSelector(
  [
    (state: State) => state.offers,
    (_state: State, props: { productId: number }) => props.productId,
  ],
  (offers, productId) => offers[productId],
)({
  ...createDefaultCachedSelectorOptions(),
  keySelector: stringComposeKeySelectors(productProp),
});

const lineSelector = (state: State, props: { lineId: number }) => state.lines[props.lineId];

describe('selector core baseline', () => {
  test('plain selector: decimal result equality and argument memoization', () => {
    const { resultEqualityCheck } = createDefaultCachedSelectorOptions();
    const range = createSelector(
      [
        (state: State, productId: number) => state.offers[productId].low,
        (state: State, productId: number) => state.offers[productId].high,
      ],
      (low, high) => new Decimal((Number(high.value) - Number(low.value)).toFixed(4)),
      { resultEqualityCheck },
    );
    let state = makeState();
    const r1 = range(state, 1);
    const r1again = range(state, 1);
    state = update(state, 2, '2.1005', 1); // another product
    const r2 = range(state, 1);
    state = update(state, 1, '1.1000', 2); // new object, same value
    const r3 = range(state, 1);
    state = update(state, 1, '1.0999', 3);
    const r4 = range(state, 1);
    rec('plain.values', str([r1, r2, r3, r4]));
    rec('plain.identity', {
      sameArgs: r1 === r1again,
      otherProductUpdate: r1 === r2,
      equalValue: r2 === r3,
      changedValue: r3 === r4,
    });
    rec('plain.recomputations', range.recomputations());
  });

  test('cached selector: composed keys, interleaved keys, inline props', () => {
    const mid = createCachedSelector(
      [
        offerSelector,
        (state: State, props: { productId: number }) => state.products[props.productId],
      ],
      (offer, product) =>
        ((Number(offer.low.value) + Number(offer.high.value)) / 2).toFixed(product.digits),
    )({
      ...createDefaultCachedSelectorOptions(),
      keySelector: stringComposeKeySelectors(productProp),
    });

    let state = makeState();
    const values: string[] = [];
    for (let i = 0; i < 6; i++) {
      // Inline props: a new object on every call, as a component render passes them.
      values.push(mid(state, { productId: 1 }), mid(state, { productId: 2 }));
      state = update(state, i % 2 === 0 ? 1 : 2, `${i % 2 === 0 ? 1 : 2}.10${i}0`, 10 + i);
    }
    rec('cached.values', values);
    rec('cached.recomputations', mid.recomputations());
    rec('cached.offerRecomputations', offerSelector.recomputations());
  });

  test('cached selector: a key that ignores a prop the inputs read', () => {
    // The key only uses `productId`, but the inputs also read `side`. Two calls
    // that differ only in `side` share one cache entry.
    const priceBySide = createCachedSelector(
      [
        offerSelector,
        (_state: State, props: { productId: number; side: 'low' | 'high' }) => props.side,
      ],
      (offer, side) => offer[side].value,
    )({
      ...createDefaultCachedSelectorOptions(),
      keySelector: stringComposeKeySelectors(productProp),
    });
    const state = makeState();
    const sequence = [
      priceBySide(state, { productId: 1, side: 'low' }),
      priceBySide(state, { productId: 1, side: 'high' }),
      priceBySide(state, { productId: 1, side: 'low' }),
    ];
    rec('sharedKey.values', sequence);
    rec('sharedKey.recomputations', priceBySide.recomputations());
  });

  test('chain + path + bound, structured, sequence, adapted, empty', () => {
    const lineOffer = createChainSelector(
      createPathSelector(lineSelector).productId(),
      defaultChainSelectorOptions,
    )
      .chain((productId) => createBoundSelector(offerSelector, { productId }))
      .build();

    const struct = createCachedStructuredSelector({
      quantity: createPathSelector(lineSelector).quantity(),
      lineId: lineProp,
    })({ ...createDefaultCachedSelectorOptions(), keySelector: lineProp });

    const seq = createCachedSequenceSelector([
      createPathSelector(lineSelector).quantity(),
      createPathSelector(lineSelector).productId(),
    ])({ ...createDefaultCachedSelectorOptions(), keySelector: lineProp });

    const adapted = createAdaptedSelector(struct, (props: { id: number }) => ({
      lineId: props.id,
    }));
    const nothing = createEmptySelector(lineSelector);

    let state = makeState();
    const a1 = lineOffer(state, { lineId: 10 });
    const s1 = struct(state, { lineId: 10 });
    const q1 = seq(state, { lineId: 10 });
    state = update(state, 2, '2.1500', 20); // unrelated product
    const a2 = lineOffer(state, { lineId: 10 });
    const s2 = struct(state, { lineId: 10 });
    const q2 = seq(state, { lineId: 10 });
    state = update(state, 1, '1.2000', 21); // the line's product
    const a3 = lineOffer(state, { lineId: 10 });
    state = reducer(state, { type: 'quantity', lineId: 10, quantity: 5 });
    const s3 = struct(state, { lineId: 10 });

    rec('chain.values', str([a1.low, a2.low, a3.low]));
    rec('chain.identity', { unrelatedUpdate: a1 === a2, ownUpdate: a2 === a3 });
    rec('struct.values', [s1, s3]);
    rec('struct.identity', { unrelatedUpdate: s1 === s2, quantityChange: s2 === s3 });
    rec('seq.values', q1);
    rec('seq.identity', { unrelatedUpdate: q1 === q2 });
    rec('adapted.value', adapted(state, { id: 11 }));
    rec('empty.value', nothing(state, { lineId: 10 }) ?? null);
  });

  test('update stream: many products, many keyed readers', () => {
    const PRODUCTS = 200;
    const UPDATES = 2000;
    const random = prng(42);

    const rangeByProduct = createCachedSelector(
      [offerSelector],
      (offer) => new Decimal((Number(offer.high.value) - Number(offer.low.value)).toFixed(4)),
    )({
      ...createDefaultCachedSelectorOptions(),
      keySelector: stringComposeKeySelectors(productProp),
    });

    let state = makeState(PRODUCTS);
    let identityKept = 0;
    let checksum = 0;
    const last = new Map<number, Decimal>();

    for (let t = 0; t < UPDATES; t++) {
      const productId = 1 + Math.floor(random() * PRODUCTS);
      // Every few updates the price does not move: a new object with an equal value.
      const low =
        random() < 0.25
          ? state.offers[productId].low.value
          : (productId + 0.1 + Math.floor(random() * 100) / 10000).toFixed(4);
      state = update(state, productId, low, t);

      // A notification pass: every reader reads its product.
      for (let id = 1; id <= PRODUCTS; id++) {
        const range = rangeByProduct(state, { productId: id });
        if (last.get(id) === range) {
          identityKept++;
        }
        last.set(id, range);
        checksum = (checksum + Number(range.value) * 10000 * id) % 1_000_000_007;
      }
    }

    rec('stream.checksum', checksum);
    rec('stream.identityKept', identityKept);
    rec('stream.recomputations', rangeByProduct.recomputations());
    rec('stream.offerRecomputations', offerSelector.recomputations());
  });

  test('hooks: useSelector and useSelectors under updates', async () => {
    const store = createStore(reducer, makeState());
    const lowByProduct = createCachedSelector(
      [offerSelector],
      (offer) => offer.low.value,
    )({
      ...createDefaultCachedSelectorOptions(),
      keySelector: stringComposeKeySelectors(productProp),
    });
    const themeSelector = (state: State) => state.ui.theme;

    const renders: Record<string, number> = {};
    const onRender: ProfilerOnRenderCallback = (id) => {
      renders[id] = (renders[id] ?? 0) + 1;
    };

    const Cell = ({ productId }: { productId: number }) =>
      createElement('span', null, useSelector(lowByProduct, { productId }));
    const Pair = () => {
      const { low, theme } = useSelectors(
        { low: lowByProduct, theme: themeSelector },
        { productId: 2 },
      );
      return createElement('b', null, `${low}/${theme}`);
    };

    const view = render(
      createElement(
        Provider,
        { store } as ComponentProps<typeof Provider>,
        createElement(Profiler, { id: 'cell1', onRender }, createElement(Cell, { productId: 1 })),
        createElement(Profiler, { id: 'cell2', onRender }, createElement(Cell, { productId: 2 })),
        createElement(Profiler, { id: 'pair', onRender }, createElement(Pair)),
      ),
    );

    // Notifications may be delivered after the dispatch returns, so each step
    // waits a macrotask for them before the next one.
    const dispatch = async (action: Action) => {
      await act(async () => {
        store.dispatch(action);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    };

    const texts: string[] = [view.container.textContent ?? ''];
    await dispatch({ type: 'update', productId: 1, low: '1.3000', ts: 1 });
    texts.push(view.container.textContent ?? '');
    await dispatch({ type: 'update', productId: 1, low: '1.3000', ts: 2 }); // same value
    texts.push(view.container.textContent ?? '');
    await dispatch({ type: 'theme' });
    texts.push(view.container.textContent ?? '');
    await dispatch({ type: 'update', productId: 2, low: '2.5000', ts: 3 });
    texts.push(view.container.textContent ?? '');

    rec('hooks.texts', texts);
    rec('hooks.renders', renders);
    view.unmount();
  });

  // Runs last: vitest runs the tests of a file in order.
  test('matches the recorded baseline', async () => {
    await expect(JSON.stringify(record, null, 2) + '\n').toMatchFileSnapshot(
      './__baseline__/patterns.json',
    );
  });
});
