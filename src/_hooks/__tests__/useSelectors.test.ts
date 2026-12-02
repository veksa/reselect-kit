import { createElement, ReactNode } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { Provider } from '@veksa/react-redux';
import { useSelectors } from '../useSelectors';

// `children` is passed positionally (oxlint forbids it as a prop), so relax the
// Provider's prop type to make `children` optional in the props object.
const StoreProvider = Provider as unknown as (props: {
  store: unknown;
  children?: ReactNode;
}) => ReactNode;

type Offer = { floor: number; ceiling: number };
type State = { offers: Record<string, Offer>; ui: { theme: string } };
type Props = { product: string };

const initialState: State = {
  offers: { EURUSD: { floor: 1, ceiling: 2 } },
  ui: { theme: 'dark' },
};

const createMockStore = (initial: State) => {
  const listeners = new Set<() => void>();
  let state = initial;

  const store = {
    getState: () => state,
    dispatch: (next: State) => {
      state = next;
      listeners.forEach((listener) => listener());
      return next;
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    replaceReducer: () => undefined,
  };

  return store;
};

const wrapperWith =
  (store: unknown) =>
  ({ children }: { children: ReactNode }) =>
    createElement(StoreProvider, { store }, children);

// react-redux notifies its listeners through a MessageChannel, so a dispatch
// only reaches the components after the next macrotask.
const dispatch = async (store: ReturnType<typeof createMockStore>, next: State) => {
  await act(async () => {
    store.dispatch(next);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const selectProduct = (_state: State, props: Props) => props.product;
const selectFloor = (state: State, props: Props) => state.offers[props.product].floor;
const selectCeiling = (state: State, props: Props) => state.offers[props.product].ceiling;

describe('useSelectors', () => {
  test('returns every selector result keyed by its name', () => {
    const store = createMockStore(initialState);

    const { result } = renderHook(
      () =>
        useSelectors(
          { product: selectProduct, floor: selectFloor, ceiling: selectCeiling },
          { product: 'EURUSD' },
        ),
      { wrapper: wrapperWith(store) },
    );

    expect(result.current).toEqual({ product: 'EURUSD', floor: 1, ceiling: 2 });
  });

  test('keeps the result reference across renders that changed nothing', () => {
    const store = createMockStore(initialState);

    const { result, rerender } = renderHook(
      ({ props }) => useSelectors({ floor: selectFloor, ceiling: selectCeiling }, props),
      {
        wrapper: wrapperWith(store),
        initialProps: { props: { product: 'EURUSD' } },
      },
    );

    const first = result.current;
    // A new-but-shallow-equal props object must not rebuild the batch.
    rerender({ props: { product: 'EURUSD' } });

    expect(result.current).toBe(first);
  });

  test('does not re-render when the update leaves every field untouched', async () => {
    const store = createMockStore(initialState);
    const renders = vi.fn();

    const { result } = renderHook(
      () => {
        renders();
        return useSelectors({ floor: selectFloor, ceiling: selectCeiling }, { product: 'EURUSD' });
      },
      { wrapper: wrapperWith(store) },
    );

    const first = result.current;
    const rendersAfterMount = renders.mock.calls.length;

    await dispatch(store, { ...initialState, ui: { theme: 'light' } });

    expect(renders.mock.calls.length).toBe(rendersAfterMount);
    expect(result.current).toBe(first);
  });

  test('keeps the result object when a tracked change leaves every value equal', async () => {
    const store = createMockStore(initialState);
    const floor = vi.fn(selectFloor);
    const ceiling = vi.fn(selectCeiling);

    const { result } = renderHook(() => useSelectors({ floor, ceiling }, { product: 'EURUSD' }), {
      wrapper: wrapperWith(store),
    });

    const first = result.current;
    const callsAfterMount = floor.mock.calls.length;

    // A new `offers` object holding the same numbers: the batch re-runs, because
    // the segment it reads changed identity, but nothing it produced did — so
    // the previous result object is handed back rather than an equal new one.
    await dispatch(store, { ...initialState, offers: { EURUSD: { floor: 1, ceiling: 2 } } });

    expect(floor.mock.calls.length).toBeGreaterThan(callsAfterMount);
    expect(ceiling.mock.calls.length).toBeGreaterThan(callsAfterMount);
    expect(result.current).toBe(first);
  });

  test('rebuilds the result when a single field changes', async () => {
    const store = createMockStore(initialState);

    const { result } = renderHook(
      () => useSelectors({ floor: selectFloor, ceiling: selectCeiling }, { product: 'EURUSD' }),
      { wrapper: wrapperWith(store) },
    );

    const first = result.current;

    await dispatch(store, { ...initialState, offers: { EURUSD: { floor: 3, ceiling: 2 } } });

    expect(result.current).not.toBe(first);
    expect(result.current).toEqual({ floor: 3, ceiling: 2 });
  });

  test('re-runs the batch when props change without a state change', () => {
    const store = createMockStore({
      offers: { EURUSD: { floor: 1, ceiling: 2 }, GBPUSD: { floor: 10, ceiling: 20 } },
      ui: { theme: 'dark' },
    });

    const { result, rerender } = renderHook(
      ({ props }) => useSelectors({ floor: selectFloor, ceiling: selectCeiling }, props),
      {
        wrapper: wrapperWith(store),
        initialProps: { props: { product: 'EURUSD' } },
      },
    );

    expect(result.current).toEqual({ floor: 1, ceiling: 2 });

    rerender({ props: { product: 'GBPUSD' } });

    expect(result.current).toEqual({ floor: 10, ceiling: 20 });
  });

  test('picks up a replaced selector in the batch', () => {
    const store = createMockStore(initialState);

    const { result, rerender } = renderHook(
      ({ factor }) =>
        useSelectors(
          { floor: (state: State, props: Props) => state.offers[props.product].floor * factor },
          { product: 'EURUSD' },
        ),
      {
        wrapper: wrapperWith(store),
        initialProps: { factor: 1 },
      },
    );

    expect(result.current).toEqual({ floor: 1 });

    rerender({ factor: 10 });

    expect(result.current).toEqual({ floor: 10 });
  });

  test('unfreezes frozen props before passing them to the selectors', () => {
    const store = createMockStore(initialState);
    let receivedProps: Props | undefined;

    renderHook(
      () =>
        useSelectors(
          {
            floor: (state: State, props: Props) => {
              receivedProps = props;
              return state.offers[props.product].floor;
            },
          },
          Object.freeze({ product: 'EURUSD' }),
        ),
      { wrapper: wrapperWith(store) },
    );

    expect(Object.isFrozen(receivedProps)).toBe(false);
    expect(receivedProps?.product).toBe('EURUSD');
  });
});
