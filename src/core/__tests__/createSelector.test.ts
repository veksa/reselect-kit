import { createSelector } from '../createSelector';
import { createCachedSelector } from '../createCachedSelector';
import { initGarbageCollector, runSweeps, SWEEP_INTERVAL } from '../sweeper';

initGarbageCollector();

interface State {
  items: Record<number, { value: number }>;
  other: number;
}

const makeState = (): State => ({ items: { 1: { value: 10 }, 2: { value: 20 } }, other: 0 });
const items = (state: State) => state.items;
const itemId = (_: State, props: { id: number }) => props.id;

describe('createSelector', () => {
  test('memoizes on the state, then on the input results', () => {
    const total = createSelector([items], (all) =>
      Object.values(all).reduce((sum, item) => sum + item.value, 0),
    );
    const state = makeState();

    expect(total(state)).toBe(30);
    expect(total(state)).toBe(30);
    expect(total({ ...state, other: 1 })).toBe(30);
    expect(total.recomputations()).toBe(1);

    expect(total({ ...state, items: { 1: { value: 1 } } })).toBe(1);
    expect(total.recomputations()).toBe(2);
  });

  test('runs a combiner without inputs once', () => {
    let calls = 0;
    const constant = createSelector([], () => ++calls);

    expect(constant({})).toBe(1);
    expect(constant({ a: 1 })).toBe(1);
    expect(constant.recomputations()).toBe(1);
  });

  test('keeps an entry per argument without a key selector', () => {
    const value = createSelector([items, itemId], (all, id) => ({ value: all[id].value }));
    const state = makeState();

    const one = value(state, { id: 1 });
    const two = value(state, { id: 2 });

    expect(one).toEqual({ value: 10 });
    expect(two).toEqual({ value: 20 });
    // Inline props reach the same entry, so the reference is kept.
    expect(value(state, { id: 1 })).toBe(one);
    expect(value({ ...state, other: 1 }, { id: 2 })).toBe(two);
    expect(value.recomputations()).toBe(2);
  });

  test('tells apart argument shapes that flatten to the same parts', () => {
    const args = createSelector(
      [(_: unknown, ...rest: unknown[]) => rest.length],
      (count) => count,
    );

    expect(args({}, { a: 1 }, 'b', 2)).toBe(3);
    expect(args({}, { a: 1, b: 2 })).toBe(1);
  });

  test('shares the result between arguments when the inputs ignore them', () => {
    const total = createSelector(
      [(state: State, _props: { id: number }) => state.items],
      (all) => ({ count: Object.keys(all).length }),
    );
    const state = makeState();
    const first = total(state, { id: 1 });

    expect(total(state, { id: 2 })).toBe(first);
    expect(total({ ...state, other: 1 }, { id: 3 })).toBe(first);
    expect(total.recomputations()).toBe(1);
  });

  test('keys plain objects with many keys by reference', () => {
    const seen = createSelector([(_: unknown, data: Record<string, number>) => data], (data) => ({
      size: Object.keys(data).length,
    }));
    const big = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`k${i}`, i]));
    const state = {};
    const first = seen(state, big);

    expect(seen(state, big)).toBe(first);
    expect(seen(state, { ...big })).not.toBe(first);
  });

  test('rejects the variadic form', () => {
    const select = createSelector as unknown as (...args: unknown[]) => unknown;

    expect(() => select(items, itemId, () => 0)).toThrow(TypeError);
  });

  test('keeps an entry for at least its lifetime when it is shorter than a sweep', () => {
    const value = createSelector([items, itemId], (all, id) => ({ value: all[id].value }), {
      cacheLifetime: SWEEP_INTERVAL / 2,
    });
    const state = makeState();
    const one = value(state, { id: 1 });

    runSweeps();
    expect(value(state, { id: 1 })).toBe(one);
  });

  test('keys object arguments by reference', () => {
    const byObject = createSelector([(_: unknown, item: { value: number }) => item], (item) => ({
      ...item,
    }));
    const item = { value: 1 };
    const state = {};

    expect(byObject(state, item)).toBe(byObject(state, item));
  });

  test('keeps the previous result when resultEqualityCheck finds them equal', () => {
    const sum = createSelector([items], (all) => ({ count: Object.keys(all).length }), {
      resultEqualityCheck: (a, b) => a.count === b.count,
    });
    const state = makeState();
    const first = sum(state);

    expect(sum({ ...state, items: { ...state.items } })).toBe(first);
    expect(sum({ ...state, items: { 1: state.items[1] } })).not.toBe(first);
    expect(sum.recomputations()).toBe(3);
  });

  describe('without resultEqualityCheck', () => {
    /** A decimal number the way such libraries keep one: sign, exponent, digits. */
    class Decimal {
      constructor(
        public readonly s: number,
        public readonly e: number,
        public readonly c: number[],
      ) {}
    }

    class Money {
      constructor(
        public readonly amount: Decimal,
        public readonly currency: string,
      ) {}
    }

    const value = (state: State) => state.items[1].value;
    const withValue = (state: State, next: number): State => ({
      ...state,
      items: { ...state.items, 1: { value: next } },
    });

    test('keeps an instance of a class with the same fields', () => {
      // 10 and -10 hold the same digits, so only the sign tells them apart.
      const price = createSelector([value], (v) => new Decimal(Math.sign(v), 1, [1]));
      const state = makeState();
      const first = price(state);

      expect(price(withValue(state, 11))).toBe(first);
      expect(price(withValue(state, -10))).not.toBe(first);
      expect(price.recomputations()).toBe(3);
    });

    test('compares instances nested in fields', () => {
      const money = createSelector(
        [value, (state: State) => state.other],
        (v, other) => new Money(new Decimal(1, 1, [v > 0 ? 1 : 2]), other > 0 ? 'EUR' : 'USD'),
      );
      const state = makeState();
      const first = money(state);

      expect(money(withValue(state, 11))).toBe(first);
      expect(money({ ...withValue(state, 11), other: 1 })).not.toBe(first);
      expect(money(withValue(state, -1))).not.toBe(first);
    });

    test('keeps a date of the same time', () => {
      const date = createSelector([value], (v) => new Date(Math.floor(v / 100)));
      const state = makeState();
      const first = date(state);

      expect(date(withValue(state, 11))).toBe(first);
      expect(date(withValue(state, 1000))).not.toBe(first);
    });

    test('compares plain objects, arrays and fieldless instances by reference', () => {
      const object = createSelector([value], () => ({ a: 1 }));
      const array = createSelector([value], () => [1]);
      const map = createSelector([value], () => new Map([[1, 1]]));
      const state = makeState();
      const next = withValue(state, 11);

      expect(object(next)).not.toBe(object(state));
      expect(array(next)).not.toBe(array(state));
      expect(map(next)).not.toBe(map(state));
    });

    test('tells apart instances by symbol and non-enumerable fields', () => {
      const tag = Symbol('tag');
      const tagged = createSelector([value], (v) => {
        const decimal = new Decimal(1, 1, [1]);
        Object.defineProperty(decimal, 'scale', { value: v });
        return Object.assign(decimal, { [tag]: v > 10 });
      });
      const state = makeState();
      const first = tagged(state);

      expect(tagged(withValue(state, 10))).toBe(first);
      expect(tagged(withValue(state, 11))).not.toBe(first);
    });

    test('compares by reference when given Object.is', () => {
      const price = createSelector([value], () => new Decimal(1, 1, [1]), {
        resultEqualityCheck: Object.is,
      });
      const state = makeState();

      expect(price(withValue(state, 11))).not.toBe(price(state));
    });
  });

  test('shares an entry between calls with the same key', () => {
    const value = createSelector([items, itemId], (all, id) => all[id].value, {
      keySelector: () => 'one',
    });
    const state = makeState();

    expect(value(state, { id: 1 })).toBe(10);
    expect(value(state, { id: 2 })).toBe(20);
    expect(value(state, { id: 2 })).toBe(20);
    expect(value.recomputations()).toBe(2);
  });

  test('compares array keys part by part', () => {
    const value = createSelector([items, itemId], (all, id) => ({ value: all[id].value }), {
      keySelector: (_: State, props: { id: number }) => ['item', props.id],
      cacheLifetime: SWEEP_INTERVAL,
    });
    const state = makeState();
    const one = value(state, { id: 1 });

    expect(value(state, { id: 1 })).toBe(one);
    expect(value(state, { id: 2 })).toEqual({ value: 20 });
    expect(value.recomputations()).toBe(2);

    runSweeps();
    runSweeps();
    expect(value(state, { id: 1 })).not.toBe(one);
  });

  test('exposes the combiner, the inputs and the key selector', () => {
    const combiner = (all: State['items']) => all;
    const keySelector = (_: State, props: { id: number }) => props.id;
    const plain = createSelector([items], combiner);
    const keyed = createSelector([items], combiner, { keySelector });

    expect(plain.resultFunc).toBe(combiner);
    expect(plain.dependencies).toEqual([items]);
    expect(plain.keySelector).toBeUndefined();
    expect(keyed.keySelector).toBe(keySelector);
  });

  test('drops entries unread for longer than cacheLifetime', () => {
    const value = createSelector([items, itemId], (all, id) => ({ value: all[id].value }), {
      cacheLifetime: SWEEP_INTERVAL,
    });
    const state = makeState();
    const one = value(state, { id: 1 });

    runSweeps();
    expect(value(state, { id: 1 })).toBe(one);

    runSweeps();
    runSweeps();
    // Moves the result shared by all entries off `one`.
    value(state, { id: 2 });
    expect(value(state, { id: 1 })).not.toBe(one);
    expect(value.recomputations()).toBe(3);

    // Kept alive by reads in between sweeps.
    const again = value(state, { id: 1 });
    for (let i = 0; i < 5; i++) {
      runSweeps();
      value(state, { id: 1 });
    }
    expect(value(state, { id: 1 })).toBe(again);
  });

  test('drops keyed entries unread for longer than cacheLifetime', () => {
    const value = createSelector([items, itemId], (all, id) => ({ value: all[id].value }), {
      keySelector: itemId,
      cacheLifetime: SWEEP_INTERVAL,
    });
    const state = makeState();
    const one = value(state, { id: 1 });

    runSweeps();
    runSweeps();
    expect(value(state, { id: 1 })).not.toBe(one);
  });
});

describe('createSelector edge cases', () => {
  test('expires entries keyed by an object in the props', () => {
    const value = createSelector(
      [items, (_: State, props: { id: number; onClick: () => void }) => props.id],
      (all, id) => ({ value: all[id].value }),
      { cacheLifetime: SWEEP_INTERVAL },
    );
    const state = makeState();
    const onClick = () => {};
    const one = value(state, { id: 1, onClick });

    expect(value(state, { id: 1, onClick })).toBe(one);

    runSweeps();
    runSweeps();
    // Moves the result shared by all entries off `one`.
    value(state, { id: 2, onClick });
    expect(value(state, { id: 1, onClick })).not.toBe(one);
  });

  test('registers again for sweeps once a sweep emptied it', () => {
    const value = createSelector([items, itemId], (all, id) => ({ value: all[id].value }), {
      keySelector: itemId,
      cacheLifetime: SWEEP_INTERVAL,
    });
    const state = makeState();

    value(state, { id: 1 });
    runSweeps();
    runSweeps();

    const again = value(state, { id: 1 });
    runSweeps();
    expect(value(state, { id: 1 })).toBe(again);
    runSweeps();
    runSweeps();
    expect(value(state, { id: 1 })).not.toBe(again);
  });

  test('keeps keyed entries apart from array keys of the same parts', () => {
    const value = createSelector([itemId], (id) => ({ id }), {
      keySelector: (_: State, props: { id: number }) => (props.id === 1 ? 'a' : ['a']),
    });
    const state = makeState();

    expect(value(state, { id: 1 })).toEqual({ id: 1 });
    expect(value(state, { id: 2 })).toEqual({ id: 2 });
  });

  test('tells apart array keys of different lengths', () => {
    const value = createSelector([itemId], (id) => ({ id }), {
      keySelector: (_: State, props: { id: number }) => (props.id === 1 ? ['a'] : ['a', undefined]),
    });
    const state = makeState();

    expect(value(state, { id: 1 })).toEqual({ id: 1 });
    expect(value(state, { id: 2 })).toEqual({ id: 2 });
  });

  test('does not call resultEqualityCheck for the first result of an entry', () => {
    let calls = 0;
    const value = createSelector([items], (all) => Object.keys(all).length, {
      resultEqualityCheck: (a, b) => {
        calls++;
        return a === b;
      },
    });

    value(makeState());
    expect(calls).toBe(0);
  });

  test('keys props by their symbol-keyed values', () => {
    const flag = Symbol('flag');
    const value = createSelector([(_: unknown, props: { [flag]: number }) => props[flag]], (v) => ({
      v,
    }));
    const state = {};

    expect(value(state, { [flag]: 1 }).v).toBe(1);
    expect(value(state, { [flag]: 2 }).v).toBe(2);
    expect(value(state, { [flag]: 1 }).v).toBe(1);
  });

  test('keys props by their non-enumerable values', () => {
    const props = (hidden: number) =>
      Object.defineProperty({}, 'hidden', { value: hidden }) as { hidden: number };
    const value = createSelector([(_: unknown, p: { hidden: number }) => p.hidden], (v) => ({ v }));
    const state = {};

    expect(value(state, props(1)).v).toBe(1);
    expect(value(state, props(2)).v).toBe(2);
  });

  test('keeps results across alternating states', () => {
    const value = createSelector([items, itemId], (all, id) => ({ value: all[id].value }));
    const a = makeState();
    const b = { ...a, other: 1 };
    const one = value(a, { id: 1 });

    value(b, { id: 2 });
    expect(value(a, { id: 1 })).toBe(one);
    expect(value(b, { id: 1 })).toBe(one);
    expect(value.recomputations()).toBe(2);
  });

  test('gives entries sharing inputs the reference resultEqualityCheck kept', () => {
    const list = createSelector(
      [(state: State, _props: { id: number }) => state.items],
      (all) => Object.keys(all),
      { resultEqualityCheck: (a, b) => a.join() === b.join() },
    );
    const state = makeState();
    const first = list(state, { id: 1 });

    // Equal items: entry 1 keeps `first`, and a new entry over the same
    // inputs gets that reference too.
    const next = { ...state, items: { ...state.items } };
    expect(list(next, { id: 1 })).toBe(first);
    expect(list(next, { id: 2 })).toBe(first);
  });

  test('recomputes once every entry has expired', () => {
    const total = createSelector(
      [(state: State, _props: { id: number }) => state.items],
      (all) => ({ count: Object.keys(all).length }),
      { cacheLifetime: SWEEP_INTERVAL },
    );
    const state = makeState();
    const first = total(state, { id: 1 });

    runSweeps();
    runSweeps();
    expect(total(state, { id: 2 })).not.toBe(first);
    expect(total.recomputations()).toBe(2);
  });

  test('passes every argument to the input selectors', () => {
    const value = createSelector(
      [(_: unknown, a: number, b: string, c: boolean) => `${a}${b}${c}`],
      (joined) => joined,
    );

    expect(value({}, 1, 'x', true)).toBe('1xtrue');
    expect(value({}, 2, 'y', false)).toBe('2yfalse');
    expect(value({}, 1, 'x', true)).toBe('1xtrue');
    expect(value.recomputations()).toBe(2);
  });

  test('keys props objects without a prototype by their contents', () => {
    const value = createSelector([itemId], (id) => ({ id }));
    const state = makeState();
    const props = Object.assign(Object.create(null), { id: 1 }) as { id: number };
    const first = value(state, props);

    expect(value(state, { id: 1 })).toBe(first);
  });
});

describe('createCachedSelector', () => {
  test('takes the key selector as a function or in options', () => {
    const state = makeState();
    const byFunction = createCachedSelector([items, itemId], (all, id) => all[id].value)(itemId);
    const byOptions = createCachedSelector(
      [items, itemId],
      (all, id) => all[id].value,
    )({ keySelector: itemId });

    expect(byFunction(state, { id: 2 })).toBe(20);
    expect(byOptions(state, { id: 1 })).toBe(10);
    expect(byFunction.keySelector).toBe(itemId);
  });

  test('builds the key selector with keySelectorCreator', () => {
    const value = createCachedSelector(
      [items, itemId],
      (all, id) => all[id].value,
    )({
      keySelectorCreator: ({ inputSelectors }) => {
        expect(inputSelectors).toEqual([items, itemId]);
        return itemId;
      },
    });

    expect(value(makeState(), { id: 1 })).toBe(10);
  });

  test('requires a key selector', () => {
    expect(() => createCachedSelector([items], (all) => all)({})).toThrow(TypeError);
  });
});
