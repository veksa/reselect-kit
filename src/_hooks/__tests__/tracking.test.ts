import { createElement, Fragment, ReactNode, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore, type Reducer } from 'redux';
import { useSelector } from '../useSelector';
import { useSelectors } from '../useSelectors';
import { createSelector } from '../../core/createSelector';
import { createCachedSelector } from '../../core/createCachedSelector';
import { createBoundSelector } from '../../createBoundSelector';
import { engineOf, newSubscriber } from '../engine';
import { tuning } from '../tuning';
import { createPropSelector } from '../../createPropSelector';
import { initGarbageCollector, runSweeps, SWEEP_INTERVAL } from '../../core/sweeper';

type Item = { name: string; price: number };
type State = {
  items: Record<string, Item>;
  order: string[];
  filter: string;
  other: number;
};

type Action =
  | { type: 'price'; id: string; price: number }
  | { type: 'add'; id: string; item: Item }
  | { type: 'remove'; id: string }
  | { type: 'filter'; value: string }
  | { type: 'other' }
  | { type: 'replace'; state: State };

const initial = (): State => ({
  items: {
    a: { name: 'A', price: 1 },
    b: { name: 'B', price: 2 },
    c: { name: 'C', price: 3 },
  },
  order: ['a', 'b', 'c'],
  filter: '',
  other: 0,
});

const reducer: Reducer<State, Action, State | undefined> = (state = initial(), action) => {
  switch (action.type) {
    case 'price':
      return {
        ...state,
        items: {
          ...state.items,
          [action.id]: { ...state.items[action.id], price: action.price },
        },
      };
    case 'add':
      return {
        ...state,
        items: { ...state.items, [action.id]: action.item },
        order: [...state.order, action.id],
      };
    case 'remove': {
      const { [action.id]: _removed, ...items } = state.items;
      return { ...state, items, order: state.order.filter((id) => id !== action.id) };
    }
    case 'filter':
      return { ...state, filter: action.value };
    case 'other':
      return { ...state, other: state.other + 1 };
    case 'replace':
      return action.state;
    default:
      return state;
  }
};

/** A number the way a decimal library keeps it: digits and an exponent. */
class Money {
  constructor(
    public readonly c: number[],
    public readonly e: number,
  ) {}
}

/** The last value a probe rendered. */
const last = <T>(values: T[]): T => values[values.length - 1];

const deepFreeze = <T>(value: T): T => {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }

  return value;
};

const StoreProvider = Provider as unknown as (props: {
  store: unknown;
  children?: ReactNode;
}) => ReactNode;

const setup = (frozen = false) => {
  const store = frozen
    ? createStore(((state: State | undefined, action: Action) =>
        deepFreeze(reducer(state, action))) as Reducer<State, Action, State | undefined>)
    : createStore(reducer);

  const mount = (children: ReactNode, strict = false) => {
    const tree = createElement(StoreProvider, { store }, children);

    return render(strict ? createElement(StrictMode, null, tree) : tree);
  };

  const dispatch = (action: Action) => act(() => void store.dispatch(action));

  return { store, mount, dispatch };
};

// The watchdog reads sampled selectors on every dispatch; the tests counting
// reads turn it off, and the one about it turns it back on.
// Subscribers are tracked once the main thread is idle; here from their first
// read, except in the test about that.
beforeEach(() => {
  tuning.watchdogSample = 0;
  tuning.eager = true;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A component reading one selector, recording each value it renders. */
const probe = <P>(selector: (state: State, props: P) => unknown, props?: P) => {
  const values: unknown[] = [];

  const Probe = () => {
    values.push(useSelector(selector as (state: State, props: P) => unknown, props as P));
    return null;
  };

  return { element: createElement(Probe), values };
};

describe('useSelector tracking', () => {
  test('runs a selector only when a part of the state it read changed', () => {
    const { mount, dispatch } = setup();
    const readA = vi.fn((s: State) => s.items.a.price);
    const readB = vi.fn((s: State) => s.items.b.price);
    const a = probe(readA);
    const b = probe(readB);

    mount(createElement(Fragment, null, a.element, b.element));
    readA.mockClear();
    readB.mockClear();

    dispatch({ type: 'price', id: 'a', price: 10 });

    expect(readA).toHaveBeenCalled();
    expect(readB).not.toHaveBeenCalled();
    expect(last(a.values)).toBe(10);
    expect(b.values).toEqual([2]);

    dispatch({ type: 'other' });

    expect(readA).toHaveBeenCalledTimes(1);
    expect(readB).not.toHaveBeenCalled();
  });

  test('returns parts of the state as they are, not their proxies', () => {
    const { store, mount, dispatch } = setup();
    const item = probe((s: State) => s.items.b);
    const list = probe((s: State) => s.order.map((id) => s.items[id]));

    mount(createElement(Fragment, null, item.element, list.element));

    expect(item.values[0]).toBe(store.getState().items.b);
    (list.values[0] as Item[]).forEach((entry, index) => {
      expect(entry).toBe(store.getState().items[store.getState().order[index]]);
    });

    // A part returned whole is depended on whole.
    dispatch({ type: 'price', id: 'b', price: 20 });

    expect(last(item.values)).toBe(store.getState().items.b);
    expect((last(list.values) as Item[])[1].price).toBe(20);
  });

  test('wakes a selector sharing a cache entry it did not compute', () => {
    const { mount, dispatch } = setup();
    const combiner = vi.fn((price: number) => price * 2);
    const selectDouble = createSelector([(s: State) => s.items.a.price], combiner);
    const first = probe((s: State) => selectDouble(s));
    // Reads a part of its own too, so it does not depend on the whole state.
    const second = probe((s: State) => selectDouble(s) + s.other);

    mount(createElement(Fragment, null, first.element, second.element));

    expect(combiner).toHaveBeenCalledTimes(1);

    dispatch({ type: 'price', id: 'a', price: 5 });

    expect(last(first.values)).toBe(10);
    expect(last(second.values)).toBe(10);
    expect(combiner).toHaveBeenCalledTimes(2);
  });

  test('tracks an entry first computed outside a tracked read', () => {
    const { store, mount, dispatch } = setup();
    const selectPrice = createSelector([(s: State) => s.items.c.price], (price) => price);

    // Computed on the raw state for this version: no paths recorded yet.
    selectPrice(store.getState());

    const view = probe(selectPrice);
    mount(view.element);

    dispatch({ type: 'price', id: 'c', price: 30 });

    expect(last(view.values)).toBe(30);
  });

  test('tracks keyed and bound selectors by their props', () => {
    const { mount, dispatch } = setup();
    const selectItem = createCachedSelector(
      [(s: State) => s.items, createPropSelector<{ id: string }>().id()],
      (items, id) => items[id]?.price,
    )({ keySelector: (_: State, props: { id: string }) => props.id });
    const selectB = createBoundSelector(selectItem, { id: 'b' });

    const keyed = probe(selectItem, { id: 'a' });
    const bound = probe(selectB as (state: State) => unknown);

    mount(createElement(Fragment, null, keyed.element, bound.element));

    dispatch({ type: 'price', id: 'a', price: 11 });
    dispatch({ type: 'price', id: 'b', price: 22 });

    expect(last(keyed.values)).toBe(11);
    expect(last(bound.values)).toBe(22);
  });

  test('follows what a combiner reads of a collection an input returned', () => {
    const { mount, dispatch } = setup();
    const combiner = vi.fn((items: State['items'], id: string) => items[id]?.price);
    const selectPrice = createCachedSelector(
      [(s: State) => s.items, createPropSelector<{ id: string }>().id()],
      combiner,
    )({ keySelector: (_: State, props: { id: string }) => props.id });

    const a = probe(selectPrice, { id: 'a' });
    const b = probe(selectPrice, { id: 'b' });

    mount(createElement(Fragment, null, a.element, b.element));
    combiner.mockClear();

    // Only the entry of `a` is computed again: `b` read `items.b` alone.
    dispatch({ type: 'price', id: 'a', price: 10 });

    expect(last(a.values)).toBe(10);
    expect(b.values).toEqual([2]);
    // The run on the raw inputs and the run that records what it reads.
    expect(combiner).toHaveBeenCalledTimes(2);
  });

  test('follows what a combiner building a class instance reads', () => {
    const { mount, dispatch } = setup();
    const combiner = vi.fn((items: State['items']) => new Money([items.a.price], 0));
    const selectMoney = createSelector([(s: State) => s.items], combiner);
    const view = probe(selectMoney);

    mount(view.element);
    combiner.mockClear();

    // The combiner read `items.a` alone, though it returns a new object each run.
    dispatch({ type: 'price', id: 'b', price: 20 });

    expect(combiner).not.toHaveBeenCalled();

    dispatch({ type: 'price', id: 'a', price: 10 });
    expect(last(view.values)).toEqual(new Money([10], 0));
  });

  test('keeps comparisons of parts of the state working in a combiner', () => {
    const { store, mount, dispatch } = setup();
    const selectSame = createSelector(
      [(s: State) => s.items.a, (s: State) => s.items[s.filter || 'b']],
      (first, second) => first === second,
    );
    const view = probe(selectSame);

    mount(view.element);
    expect(view.values).toEqual([false]);

    dispatch({ type: 'filter', value: 'a' });
    expect(last(view.values)).toBe(true);

    dispatch({ type: 'price', id: 'a', price: 3 });
    expect(last(view.values)).toBe(store.getState().items.a === store.getState().items.a);
  });

  test('notices a part a combiner only tested for being there', () => {
    const { mount, dispatch } = setup();
    const selectHas = createSelector([(s: State) => s.items.b], (item) => Boolean(item));
    const view = probe(selectHas);

    mount(view.element);
    dispatch({ type: 'remove', id: 'b' });

    expect(view.values).toEqual([true, false]);
  });

  test('depends on a collection a combiner iterates as a whole', () => {
    const { mount, dispatch } = setup();
    const combiner = vi.fn((items: State['items']) =>
      Object.values(items).reduce((sum, item) => sum + item.price, 0),
    );
    const selectTotal = createSelector([(s: State) => s.items], combiner);
    const view = probe(selectTotal);

    mount(view.element);
    dispatch({ type: 'price', id: 'c', price: 30 });
    combiner.mockClear();
    dispatch({ type: 'price', id: 'b', price: 20 });

    expect(view.values).toEqual([6, 33, 51]);
    // Known to read the collection whole: no run on proxies any more.
    expect(combiner).toHaveBeenCalledTimes(1);
  });

  test('notices a key that appears after it was read missing', () => {
    const { mount, dispatch } = setup();
    const view = probe((s: State) => s.items.d?.price ?? -1);

    mount(view.element);
    dispatch({ type: 'add', id: 'd', item: { name: 'D', price: 4 } });

    expect(view.values).toEqual([-1, 4]);
  });

  test('depends on the keys of an object it iterated', () => {
    const { mount, dispatch } = setup();
    const view = probe((s: State) => Object.keys(s.items).length);

    mount(view.element);
    dispatch({ type: 'add', id: 'd', item: { name: 'D', price: 4 } });
    dispatch({ type: 'remove', id: 'a' });

    expect(view.values).toEqual([3, 4, 3]);
  });

  test('reads a frozen state', () => {
    const { mount, dispatch } = setup(true);
    const view = probe((s: State) => s.order.map((id) => s.items[id].price));

    mount(view.element);
    dispatch({ type: 'price', id: 'c', price: 9 });

    expect(last(view.values)).toEqual([1, 2, 9]);
  });

  test('reads through a memoizer outside the kit keyed on the state', () => {
    const { mount, dispatch } = setup();

    // A reselect-like memoizer: returns its last result for the same state.
    let lastState: unknown;
    let lastResult: unknown;
    const memoized = (s: State) => {
      if (s !== lastState) {
        lastState = s;
        lastResult = s.items.a.price;
      }
      return lastResult;
    };

    const first = probe(memoized);
    const second = probe(memoized);

    mount(createElement(Fragment, null, first.element, second.element));
    dispatch({ type: 'price', id: 'a', price: 7 });

    expect(last(first.values)).toBe(7);
    expect(last(second.values)).toBe(7);
  });

  test('moves a selector reading the state some other way to the root', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    tuning.watchdogSample = 4;
    const { store, mount, dispatch } = setup();

    // Reads the store directly, which the tracking cannot see.
    const sneaky = (s: State) => s.filter + store.getState().other;
    const view = probe(sneaky);

    mount(view.element);
    dispatch({ type: 'other' });

    expect(last(view.values)).toBe('1');
    expect(error).toHaveBeenCalledWith(expect.stringContaining('sneaky'));

    dispatch({ type: 'other' });

    expect(last(view.values)).toBe('2');
  });

  test('reports where the hook was called and where the value changed, once per call site', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    tuning.watchdogSample = 4;
    const { store, mount, dispatch } = setup();

    // Two anonymous selectors, each in a component of its own: both have the
    // same name, and each is reported.
    const values: unknown[] = [];
    // One object per count, so a second read gives the same value and the
    // watchdog does not take it for a selector returning a new one every call.
    const rows = new Map<number, { row: { count: number } }>();
    const rowOf = (count: number) => {
      let row = rows.get(count);

      if (row === undefined) {
        row = { row: { count } };
        rows.set(count, row);
      }

      return row;
    };
    const First = () => {
      values.push(useSelector((s: State) => rowOf(s.filter.length + store.getState().other)));
      return null;
    };
    const Second = () => {
      values.push(useSelector((s: State) => s.filter + store.getState().other));
      return null;
    };

    mount(createElement(Fragment, null, createElement(First), createElement(Second)));
    dispatch({ type: 'other' });

    const reports = error.mock.calls
      .map(([message]) => String(message))
      .filter((message) => message.includes('tracking missed'));

    expect(reports).toHaveLength(2);
    expect(reports[0]).toContain('at .row.count');
    expect(reports[1]).toContain('as a whole');
    reports.forEach((report) => {
      expect(report).toContain('The hook was called at:');
      expect(report).toContain('tracking.test.ts');
    });
  });

  test('leaves a selector whose cache dropped its entry where it hangs', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    tuning.watchdogSample = 4;
    initGarbageCollector();
    const { mount, dispatch } = setup();

    // Once the entries are swept, a read of the selector gives a new object
    // with the same content: what the rows show still holds.
    const selectRow = createSelector(
      [(s: State, props: { id: string }) => s.items[props.id]],
      (item) => ({ price: item.price }),
      { keySelector: (_: State, props: { id: string }) => props.id, cacheLifetime: SWEEP_INTERVAL },
    );
    // Each test of the watchdog renders a component of its own: its report is
    // made once per call site, and one made in an earlier test would go unseen.
    const a = { values: [] as unknown[] };
    const b = { values: [] as unknown[] };
    const Row = ({ id, values }: { id: string; values: unknown[] }) => {
      values.push(useSelector(selectRow, { id }));
      return null;
    };

    mount(
      createElement(
        Fragment,
        null,
        createElement(Row, { id: 'a', values: a.values }),
        createElement(Row, { id: 'b', values: b.values }),
      ),
    );
    runSweeps();
    runSweeps();
    runSweeps();
    dispatch({ type: 'other' });

    expect(error).not.toHaveBeenCalled();
    dispatch({ type: 'price', id: 'a', price: 10 });
    expect(last(a.values)).toEqual({ price: 10 });
    expect(last(b.values)).toEqual({ price: 2 });
  });

  test('leaves a deep value whose cache dropped its entry where it hangs', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    tuning.watchdogSample = 4;
    initGarbageCollector();
    const { mount, dispatch } = setup();

    // A list grouped the way a screen shows it: rows deeper than the few levels
    // two runs of a function building a new value are compared to.
    const selectGroups = createSelector(
      [(s: State) => s.items, (s: State) => s.order],
      (items, order) => ({
        groups: [{ title: 'all', rows: order.map((id) => ({ id, item: { ...items[id] } })) }],
      }),
      { cacheLifetime: SWEEP_INTERVAL },
    );
    const view = { values: [] as unknown[] };
    const Groups = () => {
      view.values.push(useSelector(selectGroups));
      return null;
    };

    mount(createElement(Groups));
    runSweeps();
    runSweeps();
    runSweeps();
    dispatch({ type: 'other' });

    expect(error).not.toHaveBeenCalled();

    dispatch({ type: 'price', id: 'a', price: 10 });
    expect(
      (last(view.values) as { groups: { rows: { item: Item }[] }[] }).groups[0].rows[0].item.price,
    ).toBe(10);
  });

  test('leaves a class instance whose cache dropped its entry where it hangs', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    tuning.watchdogSample = 4;
    initGarbageCollector();
    const { mount, dispatch } = setup();

    // Money the way a decimal library keeps it: built again after a sweep, an
    // equal number in a new object.
    const selectEquity = createSelector(
      [(s: State) => s.items.a.price],
      (price) => ({ equity: new Money([price], 0) }),
      { cacheLifetime: SWEEP_INTERVAL },
    );
    const view = { values: [] as unknown[] };
    const Equity = () => {
      view.values.push(useSelector(selectEquity));
      return null;
    };

    mount(createElement(Equity));
    runSweeps();
    runSweeps();
    runSweeps();
    dispatch({ type: 'other' });

    expect(error).not.toHaveBeenCalled();

    dispatch({ type: 'price', id: 'a', price: 10 });
    expect(last(view.values)).toEqual({ equity: new Money([10], 0) });
  });

  test('follows new props to the parts they read', () => {
    const { store, mount, dispatch } = setup();
    const select = vi.fn((s: State, props: { id: string }) => s.items[props.id].price);
    const values: number[] = [];

    const View = ({ id }: { id: string }) => {
      values.push(useSelector(select, { id }));
      return null;
    };

    const view = mount(createElement(View, { id: 'a' }));
    view.rerender(createElement(StoreProvider, { store }, createElement(View, { id: 'b' })));

    // The first read after new props may still wake on the old part; from then
    // on only the new one counts.
    dispatch({ type: 'price', id: 'b', price: 200 });
    select.mockClear();

    dispatch({ type: 'price', id: 'a', price: 100 });
    expect(select).not.toHaveBeenCalled();

    dispatch({ type: 'price', id: 'b', price: 300 });
    expect(last(values)).toBe(300);
  });

  test('works under StrictMode', () => {
    const { mount, dispatch } = setup();
    const view = probe((s: State) => s.items.b.price);

    mount(view.element, true);
    dispatch({ type: 'price', id: 'b', price: 8 });

    expect(last(view.values)).toBe(8);
  });

  test('leaves the store once the last hook unmounts', () => {
    const { store, mount } = setup();
    const subscribe = vi.spyOn(store, 'subscribe');
    const view = probe((s: State) => s.other);

    const rendered = mount(view.element);
    const subscriptions = subscribe.mock.results.map((result) => result.value as () => void);

    rendered.unmount();

    expect(subscriptions.length).toBeGreaterThan(0);
    // Unsubscribing again is a no-op, and the engine took one store subscription.
    expect(subscribe.mock.calls.length).toBeLessThanOrEqual(2);
  });
});

describe('engine', () => {
  test('wakes a subscriber read on a state the tree was not walked to yet', () => {
    const store = createStore(reducer);
    const engine = engineOf(store);
    const subscriber = newSubscriber(
      (state) => (state as State).items.a.price,
      () => 'readA',
    );
    let readOnce = true;

    // Runs before the engine's own listener: reads the subscriber on a state
    // the engine has not walked to, as a render during a dispatch does.
    store.subscribe(() => {
      if (readOnce) {
        readOnce = false;
        engine.read(subscriber);
      }
    });

    const listener = vi.fn();

    engine.read(subscriber);
    engine.subscribe(subscriber, listener);

    // The value read there is the one rendered: nothing reads it again.
    store.dispatch({ type: 'price', id: 'a', price: 10 });
    listener.mockClear();
    store.dispatch({ type: 'price', id: 'a', price: 20 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(engine.read(subscriber)).toBe(20);
  });

  test('keeps a value read on a state the tree was not walked to yet', () => {
    const store = createStore(reducer);
    const engine = engineOf(store);
    // A new object on every computation: React loops if the snapshot of an
    // unchanged state is computed again.
    const subscriber = newSubscriber(
      (state) => ({ price: (state as State).items.a.price }),
      () => 'readA',
    );
    const reads: unknown[] = [];

    store.subscribe(() => {
      reads.push(engine.read(subscriber), engine.read(subscriber));
    });

    engine.read(subscriber);
    engine.subscribe(subscriber, () => {});
    store.dispatch({ type: 'other' });

    expect(reads[0]).toBe(reads[1]);
    expect(engine.read(subscriber)).toBe(reads[0]);
  });

  test('wakes a subscriber that a change reached before it subscribed', () => {
    const store = createStore(reducer);
    const engine = engineOf(store);
    const keep = engine.subscribe(
      newSubscriber(
        () => 0,
        () => 'other',
      ),
      () => {},
    );
    const subscriber = newSubscriber(
      (state) => (state as State).items.a.price,
      () => 'readA',
    );
    const listener = vi.fn();

    engine.read(subscriber);
    store.dispatch({ type: 'price', id: 'a', price: 10 });
    engine.subscribe(subscriber, listener);

    store.dispatch({ type: 'price', id: 'a', price: 20 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(engine.read(subscriber)).toBe(20);
    keep();
  });
});

describe('tracking once idle', () => {
  test('reads as without tracking until the subscriber is tracked', async () => {
    tuning.eager = false;
    const { store, mount, dispatch } = setup();
    const readA = vi.fn((s: State) => s.items.a.price);
    const view = probe(readA);

    mount(view.element);
    readA.mockClear();

    // At the root: every change reads it again.
    dispatch({ type: 'other' });
    expect(readA).toHaveBeenCalledTimes(1);

    act(() => engineOf(store).promoteAll());
    readA.mockClear();

    dispatch({ type: 'other' });
    expect(readA).not.toHaveBeenCalled();

    dispatch({ type: 'price', id: 'a', price: 4 });
    expect(last(view.values)).toBe(4);
  });

  test('learns what a combiner reads when tracked after mounting untracked', () => {
    tuning.eager = false;
    const { store, mount, dispatch } = setup();
    const combiner = vi.fn((items: State['items'], id: string) => items[id]?.price);
    const selectPrice = createCachedSelector(
      [(s: State) => s.items, createPropSelector<{ id: string }>().id()],
      combiner,
    )({ keySelector: (_: State, props: { id: string }) => props.id });
    const a = probe(selectPrice, { id: 'a' });
    const b = probe(selectPrice, { id: 'b' });

    mount(createElement(Fragment, null, a.element, b.element));
    act(() => engineOf(store).promoteAll());
    combiner.mockClear();

    // `b` depends on `items.b`, not on the whole collection.
    dispatch({ type: 'price', id: 'a', price: 10 });

    expect(last(a.values)).toBe(10);
    expect(b.values).toEqual([2]);
    expect(combiner.mock.calls.every(([, id]) => id === 'a')).toBe(true);
  });

  test('tracks the subscribers by itself once idle', async () => {
    tuning.eager = false;
    const { mount, dispatch } = setup();
    const readA = vi.fn((s: State) => s.items.a.price);
    const view = probe(readA);

    mount(view.element);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    readA.mockClear();

    dispatch({ type: 'other' });
    expect(readA).not.toHaveBeenCalled();
    expect(view.values).toEqual([1]);
  });

  test('waits for a deferred notification instead of asking for slices back to back', () => {
    tuning.eager = false;
    vi.useFakeTimers();

    try {
      // Listeners told only when `notify` runs, as with a store that notifies
      // on the next animation frame.
      const base = createStore(reducer);
      const listeners = new Set<() => void>();
      const store = {
        ...base,
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => void listeners.delete(listener);
        },
      };
      const notify = () => listeners.forEach((listener) => listener());
      const readA = vi.fn((s: State) => s.items.a.price);
      const view = probe(readA);

      render(createElement(StoreProvider, { store }, view.element));
      base.dispatch({ type: 'other' });

      // The slice finds the store ahead of the tree and asks for no other one.
      act(() => void vi.advanceTimersToNextTimer());
      expect(vi.getTimerCount()).toBe(0);

      // The walk schedules the slice that tracks the subscriber.
      act(notify);
      expect(vi.getTimerCount()).toBe(1);
      act(() => void vi.runAllTimers());
      readA.mockClear();

      base.dispatch({ type: 'filter', value: 'x' });
      act(notify);
      expect(readA).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('useSelectors tracking', () => {
  test('runs the batch only when a part one of them read changed', () => {
    const { mount, dispatch } = setup();
    const readA = vi.fn((s: State) => s.items.a.price);
    const readFilter = vi.fn((s: State) => s.filter);
    const values: unknown[] = [];

    const View = () => {
      values.push(useSelectors({ a: readA, filter: readFilter }));
      return null;
    };

    mount(createElement(View));
    readA.mockClear();

    dispatch({ type: 'price', id: 'b', price: 5 });
    expect(readA).not.toHaveBeenCalled();

    dispatch({ type: 'filter', value: 'x' });
    expect(readA).toHaveBeenCalledTimes(1);
    expect(last(values)).toEqual({ a: 1, filter: 'x' });
  });
});

describe('fuzz: tracked reads match plain reads', () => {
  // A small deterministic generator, so a failure replays.
  const random = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };

  // Seeds above 5 start untracked and are tracked at random steps, so tracked
  // subscribers and ones at the root meet.
  test.each([1, 2, 3, 4, 5, 6, 7, 8])('seed %i', (seed) => {
    tuning.eager = seed <= 5;
    const next = random(seed);
    const pick = <T>(values: T[]) => values[Math.floor(next() * values.length)];
    const ids = ['a', 'b', 'c', 'd', 'e'];

    const selectItems = createSelector([(s: State) => s.items], (items) => items);
    const selectVisible = createSelector(
      [selectItems, (s: State) => s.order, (s: State) => s.filter],
      (items, order, filter) =>
        order.filter((id) => items[id] !== undefined && items[id].name.includes(filter)),
    );
    const selectPrice = createCachedSelector(
      [(s: State, props: { id: string }) => s.items[props.id]],
      (item) => item?.price,
    )({ keySelector: (_: State, props: { id: string }) => props.id });

    // A combiner indexing a collection an input returned.
    const selectById = createCachedSelector(
      [(s: State) => s.items, (_: State, props: { id: string }) => props.id],
      (items, id) => (items[id] ? `${items[id].name}:${items[id].price}` : 'none'),
    )({ keySelector: (_: State, props: { id: string }) => props.id });
    // A combiner walking a list and a collection.
    const selectNames = createSelector(
      [(s: State) => s.order, (s: State) => s.items],
      (order, items) => order.map((id) => items[id]?.name).join(),
    );

    const selectors: [string, (state: State, props: { id: string }) => unknown][] = [
      ['price', (s, p) => s.items[p.id]?.price],
      ['cached', selectPrice],
      ['visible', (s) => selectVisible(s).join()],
      ['count', (s) => Object.keys(s.items).length],
      ['has', (s, p) => p.id in s.items],
      ['total', (s) => s.order.reduce((sum, id) => sum + (s.items[id]?.price ?? 0), 0)],
      ['other', (s) => s.other],
      // A cache hit next to a read of its own: the hit's paths must be passed
      // on, or the read of its own alone would decide when it is woken.
      ['visibleOther', (s) => `${selectVisible(s).join()}|${s.other}`],
      ['cachedOther', (s, p) => `${String(selectPrice(s, p))}|${s.other}`],
      ['byId', (s, p) => selectById(s, p)],
      ['byIdOther', (s, p) => `${String(selectById(s, p))}|${s.other}`],
      ['names', (s) => selectNames(s)],
    ];

    const { store, mount, dispatch } = setup(seed % 2 === 0);
    const rendered = new Map<string, unknown>();

    const View = ({
      name,
      select,
      id,
    }: {
      name: string;
      select: (s: State, p: { id: string }) => unknown;
      id: string;
    }) => {
      rendered.set(`${name}:${id}`, useSelector(select, { id }));
      return null;
    };

    mount(
      createElement(
        Fragment,
        null,
        ...selectors.flatMap(([name, select]) =>
          ids.map((id) => createElement(View, { key: `${name}:${id}`, name, select, id })),
        ),
      ),
    );

    for (let step = 0; step < 200; step++) {
      const id = pick(ids);
      const roll = next();

      if (seed > 5 && next() < 0.05) {
        act(() => engineOf(store).promoteAll());
      }

      if (roll < 0.4) {
        if (store.getState().items[id])
          dispatch({ type: 'price', id, price: Math.floor(next() * 50) });
      } else if (roll < 0.55) {
        if (!store.getState().items[id])
          dispatch({ type: 'add', id, item: { name: id.toUpperCase(), price: 1 } });
      } else if (roll < 0.7) {
        if (store.getState().items[id]) dispatch({ type: 'remove', id });
      } else if (roll < 0.85) {
        dispatch({ type: 'filter', value: pick(['', 'A', 'B', 'C']) });
      } else {
        dispatch({ type: 'other' });
      }

      const state = store.getState();

      for (const [name, select] of selectors) {
        for (const each of ids) {
          expect(rendered.get(`${name}:${each}`), `${name}:${each} at step ${step}`).toEqual(
            select(state, { id: each }),
          );
        }
      }
    }
  });
});
