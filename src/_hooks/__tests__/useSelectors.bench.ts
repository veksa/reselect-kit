import { createElement, Fragment, ReactNode } from 'react';
import { bench, describe } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Provider } from '@veksa/react-redux';
import { useSelector } from '../useSelector';
import { useSelectors } from '../useSelectors';
import { createCachedStructuredSelector } from '../../createCachedStructuredSelector';

type Offer = {
  floor: number;
  ceiling: number;
  last: number;
  high: number;
  low: number;
  quantity: number;
};

type State = { offers: Record<string, Offer> };
type Props = { product: string };

const StoreProvider = Provider as unknown as (props: {
  store: unknown;
  children?: ReactNode;
}) => ReactNode;

// A offer table: one row per product, seven fields read per row.
const ROWS = 100;

const products = Array.from({ length: ROWS }, (_, index) => `SYM${index}`);

const state: State = {
  offers: Object.fromEntries(
    products.map((product, index) => [
      product,
      {
        floor: index,
        ceiling: index + 1,
        last: index,
        high: index + 2,
        low: index - 2,
        quantity: index,
      },
    ]),
  ),
};

const store = {
  getState: () => state,
  dispatch: (action: unknown) => action,
  subscribe: () => () => undefined,
  replaceReducer: () => undefined,
} as unknown as never;

const selectProduct = (_state: State, props: Props) => props.product;
const selectFloor = (state: State, props: Props) => state.offers[props.product].floor;
const selectCeiling = (state: State, props: Props) => state.offers[props.product].ceiling;
const selectLast = (state: State, props: Props) => state.offers[props.product].last;
const selectHigh = (state: State, props: Props) => state.offers[props.product].high;
const selectLow = (state: State, props: Props) => state.offers[props.product].low;
const selectQuantity = (state: State, props: Props) => state.offers[props.product].quantity;

const fields = {
  product: selectProduct,
  floor: selectFloor,
  ceiling: selectCeiling,
  last: selectLast,
  high: selectHigh,
  low: selectLow,
  quantity: selectQuantity,
};

// The alternative that already exists: one module-level cached structured
// selector, read through a single `useSelector`. One subscription per row too,
// but the memoization is shared by every row and keyed by product.
const selectOfferView = createCachedStructuredSelector(fields)(
  (_state: State, props: Props) => props.product,
);

const HooksRow = ({ product }: Props) => {
  const props = { product };

  useSelector(selectProduct, props);
  useSelector(selectFloor, props);
  useSelector(selectCeiling, props);
  useSelector(selectLast, props);
  useSelector(selectHigh, props);
  useSelector(selectLow, props);
  useSelector(selectQuantity, props);

  return null;
};

const BatchRow = ({ product }: Props) => {
  useSelectors(fields, { product });

  return null;
};

const StructuredRow = ({ product }: Props) => {
  useSelector(selectOfferView, { product });

  return null;
};

const createTree = (Row: (props: Props) => ReactNode) => {
  return ({ generation }: { generation: number }) => {
    const children: ReactNode[] = [];

    for (let index = 0; index < ROWS; index++) {
      children.push(createElement(Row, { key: index, product: products[index] }));
    }

    return createElement(
      StoreProvider,
      { store },
      createElement(Fragment, { key: generation }, ...children),
    );
  };
};

const trees = {
  'useSelector x7': createTree(HooksRow),
  useSelectors: createTree(BatchRow),
  'structured selector': createTree(StructuredRow),
};

const benchRerender = (name: string, Tree: (props: { generation: number }) => ReactNode) => {
  let mounted: ReturnType<typeof render> | null = null;
  let generation = 0;

  bench(
    name,
    () => {
      // The key is stable: the same rows re-render, nothing remounts.
      mounted!.rerender(createElement(Tree, { generation: 0 }));
      generation++;
    },
    {
      setup: () => {
        mounted = render(createElement(Tree, { generation }));
      },
      teardown: () => {
        cleanup();
        mounted = null;
      },
    },
  );
};

// A parent re-render of the whole table: no state change, no props change, so
// nothing recomputes. This is subscription and hook overhead only.
describe(`re-render ${ROWS} rows x 7 fields`, () => {
  for (const [name, Tree] of Object.entries(trees)) {
    benchRerender(name, Tree);
  }
});

// Mount pays for the subscriptions themselves: 700 store listeners for the
// per-field variant against 100 for the other two.
describe(`mount ${ROWS} rows x 7 fields`, () => {
  for (const [name, Tree] of Object.entries(trees)) {
    bench(name, () => {
      render(createElement(Tree, { generation: 0 }));
      cleanup();
    });
  }
});
