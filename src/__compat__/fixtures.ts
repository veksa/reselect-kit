/**
 * State and selector graph shared by the cost benchmark and the memory
 * measurement: a offer per product, a keyed range on top, and a chain from a
 * line to its product's range.
 */
import { createBoundSelector } from '../createBoundSelector';
import { createChainSelector } from '../createChainSelector';
import { createPathSelector } from '../createPathSelector';
import { createPropSelector } from '../createPropSelector';
import { stringComposeKeySelectors } from '../keys/stringComposeKeySelectors';
import {
  createCachedSelector,
  createDefaultCachedSelectorOptions,
  Decimal,
  defaultChainSelectorOptions,
} from './core';

export type Offer = { low: Decimal; high: Decimal; ts: number };
export type State = {
  offers: Record<number, Offer>;
  lines: Record<number, { productId: number; quantity: number }>;
};

export const PRODUCTS = 1000;

export const makeState = (): State => {
  const offers: State['offers'] = {};
  const lines: State['lines'] = {};
  for (let id = 1; id <= PRODUCTS; id++) {
    offers[id] = { low: new Decimal(`${id}.1000`), high: new Decimal(`${id}.1002`), ts: 0 };
    lines[id] = { productId: id, quantity: id % 7 };
  }
  return { offers, lines };
};

const productProp = createPropSelector<{ productId: number }>().productId();
export const lineProp = createPropSelector<{ lineId: number }>().lineId();

export const makeSelectors = () => {
  const offer = createCachedSelector(
    [
      (state: State) => state.offers,
      (_state: State, props: { productId: number }) => props.productId,
    ],
    (offers, productId) => offers[productId],
  )({
    ...createDefaultCachedSelectorOptions(),
    keySelector: stringComposeKeySelectors(productProp),
  });

  const range = createCachedSelector(
    [offer],
    (q) => new Decimal((Number(q.high.value) - Number(q.low.value)).toFixed(4)),
  )({
    ...createDefaultCachedSelectorOptions(),
    keySelector: stringComposeKeySelectors(productProp),
  });

  const lineOffer = createChainSelector(
    createPathSelector(
      (state: State, props: { lineId: number }) => state.lines[props.lineId],
    ).productId(),
    defaultChainSelectorOptions,
  )
    .chain((productId) => createBoundSelector(range, { productId }))
    .build();

  return { range, lineOffer };
};

/** One update on one product: a new low, as an immutable update. */
export const updateState = (state: State, t: number): State => {
  const productId = 1 + (t % PRODUCTS);
  return {
    ...state,
    offers: {
      ...state.offers,
      [productId]: {
        ...state.offers[productId],
        low: new Decimal(`${productId}.${1000 + (t % 7)}`),
        ts: t,
      },
    },
  };
};
