import type {
  GetParamsFromSelectors,
  GetStateFromSelectors,
  SelectorArray,
  SelectorResultArray,
} from './types';
import { isCollecting, registerSweep, SWEEP_INTERVAL, sweepClock } from './sweeper';

/** Computes the cache key of a call from the selector's own arguments. */
export type KeySelector<S = any> = (state: S, ...params: any[]) => any;

export type EqualityFn<T = any> = (a: T, b: T) => boolean;

/** The function computing the result from the results of the input selectors. */
export type Combiner<InputSelectors extends SelectorArray, Result> = (
  ...results: SelectorResultArray<InputSelectors>
) => Result;

export interface CreateSelectorOptions<Result = any, State = any> {
  /**
   * Chooses the cache entry of a call. Without it the key is built from the
   * arguments after `state`: each argument is one level of the cache, and a
   * plain-object argument (props) contributes its own keys and values, so an
   * inline `{ id }` object reaches the same entry on every call. With it, the
   * key it returns is the whole key, and calls that map to the same key share
   * one entry, as they do in re-reselect.
   */
  keySelector?: KeySelector<State>;
  /**
   * Compares a newly computed result with the previous one of the same entry;
   * when it reports them equal, the previous result is returned instead, so
   * its reference is kept.
   */
  resultEqualityCheck?: EqualityFn<Result>;
  /**
   * Drops entries not read for this many milliseconds. Entries are swept by
   * the garbage collector started with `initGarbageCollector()`, so an entry
   * lives up to one sweep interval longer. Without it entries are kept for
   * the lifetime of the selector.
   */
  cacheLifetime?: number;
}

/**
 * The input selectors' params, with the `never` an empty input list gives
 * normalised to an empty tuple, which would otherwise collapse every tuple it
 * is spread into.
 */
export type InputParams<InputSelectors extends SelectorArray> = [
  GetParamsFromSelectors<InputSelectors>,
] extends [never]
  ? []
  : GetParamsFromSelectors<InputSelectors>;

/** The input selectors' state, `unknown` for an empty input list. */
export type InputState<InputSelectors extends SelectorArray> = InputSelectors extends []
  ? unknown
  : GetStateFromSelectors<InputSelectors>;

/** A selector made by {@link createSelector}. */
export type OutputSelector<InputSelectors extends SelectorArray, Result> = MemoizedSelector<
  InputState<InputSelectors>,
  Result,
  InputParams<InputSelectors>,
  SelectorResultArray<InputSelectors>
>;

/**
 * A selector made by {@link createSelector}, typed by what it takes and
 * returns rather than by its input selectors. A selector built on others
 * would otherwise carry their whole graph in its type, which grows with every
 * level until TypeScript stops instantiating it ("excessively deep").
 */
export interface MemoizedSelector<
  State,
  Result,
  Params extends readonly any[],
  CombinerArgs extends readonly unknown[],
> {
  (state: State, ...params: Params): Result;
  /** The combiner, unmemoized. */
  resultFunc: (...results: CombinerArgs) => Result;
  /** The input selectors. */
  dependencies: SelectorArray;
  /** How many times the combiner has run, over all cache entries. */
  recomputations: () => number;
  /** Present when the selector was given one. */
  keySelector?: KeySelector<State>;
}

/** The memoized state of one cache entry. */
interface Entry {
  /**
   * The selector's state version at the last call, 0 before the first. The
   * state itself is held once per selector, not per entry, so idle entries do
   * not keep old states alive.
   */
  version: number;
  /** Whether the entry is in the selector's set of entries that can expire. */
  tracked: boolean;
  /** The arguments after `state` of the last call; only kept with a `keySelector`. */
  params: unknown[] | null;
  /** The results of the input selectors the result was computed from. */
  inputs: unknown[] | null;
  result: unknown;
  /** The sweep clock at the last read, for `cacheLifetime`. */
  readAt: number;
  /** Where the entry is stored: its key-tree node, or its key from `keySelector`. */
  node: Node | null;
  key: unknown;
}

/** A level of the key tree. */
interface Node {
  /** Children under primitive key parts. */
  primitives: Map<unknown, Node> | null;
  /** Children under object and function key parts. */
  objects: WeakMap<object, Node> | null;
  /** How many children were stored in `objects` and not deleted since. */
  objectCount: number;
  entry: Entry | null;
  parent: Node | null;
  /** The key part this node is stored under in its parent. */
  part: unknown;
}

const NONE: unique symbol = Symbol('none');

/**
 * Marks the start of a plain-object argument in the key, together with its
 * number of own keys, so `({ a: 1 }, 'b', 2)` and `({ a: 1, b: 2 })` do not
 * reach the same entry.
 */
const objectMarkers: symbol[] = [];
const objectMarker = (size: number) =>
  objectMarkers[size] ?? (objectMarkers[size] = Symbol(`object(${size})`));

/**
 * Plain objects with more enumerable keys than this are keyed by reference: they are
 * data, such as a dictionary of entities, rather than props, and walking them
 * on every call would cost a level per key.
 */
const MAX_KEYED_PROPS = 16;

/** Marks a plain-object argument keyed by reference. */
const BY_REFERENCE: unique symbol = Symbol('by reference');

const newNode = (parent: Node | null, part: unknown): Node => ({
  primitives: null,
  objects: null,
  objectCount: 0,
  entry: null,
  parent,
  part,
});

const newEntry = (node: Node | null, key: unknown): Entry => ({
  version: 0,
  tracked: false,
  params: null,
  inputs: null,
  result: undefined,
  readAt: 0,
  node,
  key,
});

const isObjectLike = (value: unknown): value is object =>
  (typeof value === 'object' && value !== null) || typeof value === 'function';

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const proto = Object.getPrototypeOf(value);

  return proto === Object.prototype || proto === null;
};

/**
 * Whether an argument after `state` is told apart only by its reference, so a
 * change made to it in place goes unseen: an object that is not plain, or a
 * plain one with more than {@link MAX_KEYED_PROPS} enumerable keys. Smaller plain
 * objects are keyed by their contents.
 */
export const isKeyedByReference = (arg: unknown): boolean =>
  isObjectLike(arg) && (!isPlainObject(arg) || hasManyKeys(arg));

/**
 * Whether a plain object has more than {@link MAX_KEYED_PROPS} enumerable
 * string keys. Counted with `for…in`, which allocates nothing and stops early:
 * this runs on every call of a bound selector. Symbol-keyed and non-enumerable
 * props do not count towards the limit, but are still part of a content key.
 */
const hasManyKeys = (arg: object): boolean => {
  let count = 0;

  for (const _ in arg) {
    if (++count > MAX_KEYED_PROPS) {
      return true;
    }
  }

  return false;
};

const child = (node: Node, part: unknown): Node => {
  if (isObjectLike(part)) {
    const objects = node.objects ?? (node.objects = new WeakMap());
    let next = objects.get(part);

    if (next === undefined) {
      next = newNode(node, part);
      objects.set(part, next);
      node.objectCount++;
    }

    return next;
  }

  const primitives = node.primitives ?? (node.primitives = new Map());
  let next = primitives.get(part);

  if (next === undefined) {
    next = newNode(node, part);
    primitives.set(part, next);
  }

  return next;
};

/** Walks the key tree along the arguments after `state`, creating levels on the way. */
const findNode = (root: Node, args: IArguments): Node => {
  let node = root;

  for (let i = 1; i < args.length; i++) {
    const arg = args[i];

    if (isPlainObject(arg)) {
      // Every own key: symbol-keyed and non-enumerable props are read by input
      // selectors too, so they are part of the key.
      if (hasManyKeys(arg)) {
        node = child(child(node, BY_REFERENCE), arg);
        continue;
      }

      const keys = Reflect.ownKeys(arg);
      const size = keys.length;

      node = child(node, objectMarker(size));

      for (let k = 0; k < size; k++) {
        const key = keys[k];
        node = child(child(node, key), (arg as Record<PropertyKey, unknown>)[key]);
      }
    } else {
      node = child(node, arg);
    }
  }

  return node;
};

/**
 * Walks the key tree along the parts of an array key. The length comes first,
 * so `['a']` and `['a', undefined]` do not reach the same entry.
 */
const findKeyNode = (root: Node, key: readonly unknown[]): Node => {
  let node = child(root, key.length);

  for (let i = 0; i < key.length; i++) {
    node = child(node, key[i]);
  }

  return node;
};

/**
 * Removes a node that holds nothing, then its ancestors that are left holding
 * nothing. A level whose object children were not all deleted here is kept:
 * a `WeakMap` cannot tell whether the garbage collector took some, and those
 * go with their key objects anyway.
 */
const prune = (node: Node) => {
  let current: Node | null = node;

  while (
    current !== null &&
    current.parent !== null &&
    current.entry === null &&
    current.objectCount === 0 &&
    (current.primitives === null || current.primitives.size === 0)
  ) {
    const parent: Node = current.parent;

    if (isObjectLike(current.part)) {
      if (parent.objects?.delete(current.part) && --parent.objectCount === 0) {
        parent.objects = null;
      }
    } else {
      parent.primitives?.delete(current.part);
    }
    current = parent;
  }
};

const sameResults = (a: unknown[], b: unknown[]) => {
  if (a.length !== b.length) {
    return false;
  }

  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }

  return true;
};

const sameParams = (params: unknown[], args: IArguments) => {
  if (params.length !== args.length - 1) {
    return false;
  }

  for (let i = 0; i < params.length; i++) {
    if (params[i] !== args[i + 1]) {
      return false;
    }
  }

  return true;
};

/**
 * Creates a memoized selector with a cache entry per key.
 *
 * Each entry remembers the state and arguments of its last call and returns
 * its result again when they are unchanged. Otherwise it runs the input
 * selectors and recomputes only if one of their results changed. A recomputed
 * result that `resultEqualityCheck` finds equal to the previous one is
 * replaced by it.
 */
export function createSelector<InputSelectors extends SelectorArray, Result>(
  inputSelectors: [...InputSelectors],
  combiner: Combiner<InputSelectors, Result>,
  options: CreateSelectorOptions<Result, GetStateFromSelectors<InputSelectors>> = {},
): OutputSelector<InputSelectors, Result> {
  if (!Array.isArray(inputSelectors) || typeof combiner !== 'function') {
    throw new TypeError(
      'createSelector: pass the input selectors as an array, then the combiner: createSelector([a, b], combiner).',
    );
  }

  const { keySelector, resultEqualityCheck, cacheLifetime } = options;
  const keyOf = keySelector as ((...args: unknown[]) => unknown) | undefined;
  const inputs = inputSelectors as unknown as ((...args: unknown[]) => unknown)[];
  const resultFunc = combiner as unknown as (...args: unknown[]) => unknown;
  const inputCount = inputs.length;

  let recomputations = 0;

  // Without a key selector: the key tree. With one: a map from its keys, and a
  // key tree of its own for array keys.
  const root = newNode(null, undefined);
  const byKey = new Map<unknown, Entry>();
  const keyRoot = newNode(null, undefined);

  // Without a key selector, the last input results and the result computed
  // from them are shared by every entry, so entries whose inputs ignore the
  // arguments still compute once, as a single memoized selector would.
  let lastInputs: unknown[] | null = null;
  let lastResult: unknown;

  // The state of the last call, and a number that changes with it.
  let lastState: unknown = NONE;
  let version = 0;

  // Entries that can expire; only tracked with a `cacheLifetime` once the
  // garbage collector runs, so nothing holds on to them otherwise.
  const live = cacheLifetime === undefined ? null : new Set<Entry>();

  const sweep = (now: number) => {
    const set = live as Set<Entry>;

    set.forEach((entry) => {
      // `readAt` is the clock of the sweep before the read, so the read may
      // have happened up to one interval later: only that much is certain.
      if (now - entry.readAt - SWEEP_INTERVAL >= (cacheLifetime as number)) {
        set.delete(entry);

        if (entry.node === null) {
          byKey.delete(entry.key);
        } else {
          entry.node.entry = null;
          prune(entry.node);
        }
      }
    });

    if (set.size > 0) {
      return true;
    }

    // Nothing left to share the last result with.
    lastInputs = null;
    lastResult = undefined;

    return false;
  };

  // Stamps a read. An entry created before the garbage collector started is
  // put up for expiry on its first read after.
  const touch = (entry: Entry) => {
    entry.readAt = sweepClock();

    if (live !== null && !entry.tracked && isCollecting()) {
      if (live.size === 0) registerSweep(sweep);
      live.add(entry);
      entry.tracked = true;
    }
  };

  const evaluate = (entry: Entry, args: IArguments) => {
    const previous = entry.inputs;
    let results: unknown[] | null = null;

    for (let i = 0; i < inputCount; i++) {
      const input = inputs[i];
      const value =
        args.length === 1
          ? input(args[0])
          : args.length === 2
            ? input(args[0], args[1])
            : input.apply(null, args as unknown as unknown[]);

      if (results === null) {
        if (previous !== null && previous[i] === value) {
          continue;
        }

        // The results before this one are unchanged.
        results = i === 0 ? [] : (previous as unknown[]).slice(0, i);
      }

      results[i] = value;
    }

    if (results === null) {
      if (previous !== null) {
        return entry.result;
      }

      // No input selectors: the combiner runs once.
      results = [];
    }

    let result: unknown;

    if (keySelector === undefined && lastInputs !== null && sameResults(lastInputs, results)) {
      result = lastResult;
    } else {
      recomputations++;
      result = resultFunc.apply(null, results);

      if (keySelector === undefined) {
        lastInputs = results;
        lastResult = result;
      }
    }

    entry.inputs = results;

    if (
      previous !== null &&
      resultEqualityCheck !== undefined &&
      resultEqualityCheck(entry.result as Result, result as Result)
    ) {
      // Entries sharing these inputs get the reference this one keeps.
      if (keySelector === undefined) {
        lastResult = entry.result;
      }

      return entry.result;
    }

    entry.result = result;

    return result;
  };

  function selector(state: unknown): unknown {
    const args = arguments;
    let entry: Entry;

    if (state !== lastState) {
      lastState = state;
      version++;
    }

    if (keySelector === undefined) {
      const node = args.length === 1 ? root : findNode(root, args);

      if (node.entry === null) {
        node.entry = newEntry(node, undefined);
      }

      entry = node.entry;

      // The key holds every argument after `state`, so the same entry means the
      // same arguments.
      if (entry.version === version) {
        touch(entry);
        return entry.result;
      }
    } else {
      const key =
        args.length === 1
          ? keyOf!(state)
          : args.length === 2
            ? keyOf!(state, args[1])
            : keyOf!.apply(null, args as unknown as unknown[]);

      if (Array.isArray(key)) {
        // A composed array key is compared part by part, as one level each.
        const node = findKeyNode(keyRoot, key);

        if (node.entry === null) {
          node.entry = newEntry(node, undefined);
        }

        entry = node.entry;
      } else {
        let found = byKey.get(key);

        if (found === undefined) {
          found = newEntry(null, key);
          byKey.set(key, found);
        }

        entry = found;
      }

      // Calls with different arguments may share a key, so they are compared too.
      if (entry.version === version && entry.params !== null && sameParams(entry.params, args)) {
        touch(entry);
        return entry.result;
      }
    }

    const result = evaluate(entry, args);

    entry.version = version;
    if (keySelector !== undefined) {
      entry.params = Array.prototype.slice.call(args, 1);
    }
    touch(entry);

    return result;
  }

  return Object.assign(selector, {
    resultFunc: combiner,
    dependencies: inputSelectors,
    recomputations: () => recomputations,
    ...(keySelector === undefined ? {} : { keySelector }),
  }) as unknown as OutputSelector<InputSelectors, Result>;
}
