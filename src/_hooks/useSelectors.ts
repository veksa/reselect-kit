import { shallowEqual } from 'react-redux';
import type { SelectorResultsMap, SelectorsObject } from '../core/types';
import { useRef } from 'react';
import { unfreezeProps } from '../_helpers/unfreezeProps';
import { getSelectorName } from '../_helpers/getSelectorName';
import { type Frame, unwrap } from '../core/tracking';
import { MergedParams } from '../types';
import { useSubscriber } from './useSubscriber';

type SelectorsMap = Record<string, Function>;

type SelectorsCache = {
  keys: string[];
  selectors: Function[];
  props: unknown;
  unfrozenProps: unknown;
  results: unknown[];
  value: Record<string, unknown> | null;
  compute: (state: unknown, frame: Frame | null) => unknown;
  name: () => string;
};

const readSelectors = (cache: SelectorsCache, selectors: SelectorsMap) => {
  const keys: string[] = [];
  const fns: Function[] = [];

  for (const key in selectors) {
    if (Object.prototype.hasOwnProperty.call(selectors, key)) {
      keys.push(key);
      fns.push(selectors[key]);
    }
  }

  cache.keys = keys;
  cache.selectors = fns;
  // Filled in ascending index order on the first run, so the array stays packed.
  cache.results = [];
  cache.value = null;
};

/**
 * One pass over the incoming object instead of `shallowEqual`, which would
 * allocate a key array for each side on every render of every call site. Key
 * order is part of the comparison, so a renamed key is caught as well.
 */
const hasSameSelectors = (cache: SelectorsCache, selectors: SelectorsMap) => {
  const { keys, selectors: fns } = cache;
  let index = 0;

  for (const key in selectors) {
    if (Object.prototype.hasOwnProperty.call(selectors, key)) {
      if (index === keys.length || keys[index] !== key || fns[index] !== selectors[key]) {
        return false;
      }

      index++;
    }
  }

  return index === keys.length;
};

/**
 * The structured part: every selector runs, but the result object is rebuilt
 * only when some field actually changed. An unchanged batch keeps its previous
 * reference, so the component does not re-render — no result allocation and
 * no comparison pass on the steady path.
 */
const select = (cache: SelectorsCache, state: unknown, frame: Frame | null) => {
  const { keys, selectors, unfrozenProps, results } = cache;
  const count = keys.length;

  let changed = cache.value === null;

  for (let index = 0; index < count; index++) {
    const result = unwrap(selectors[index](state, unfrozenProps), frame);

    if (!Object.is(result, results[index])) {
      results[index] = result;
      changed = true;
    }
  }

  if (!changed) {
    return cache.value;
  }

  const value: Record<string, unknown> = {};

  for (let index = 0; index < count; index++) {
    value[keys[index]] = results[index];
  }

  cache.value = value;

  return value;
};

/**
 * Reads a batch of selectors through a single store subscription and returns
 * their results as one object.
 *
 * Seven `useSelector` calls in a row component mean seven subscribers and
 * seven `useSyncExternalStore` instances. This collapses them into one; the
 * trade-off is that a change in a part of the state any of them read re-runs
 * the whole batch, which for memoized selectors is a cache hit per field.
 *
 * The memoization lives in the component instance, so rows do not compete for
 * a shared cache the way a module-level structured selector would.
 */
export function useSelectors<M extends SelectorsObject>(
  selectors: M,
  ...params: MergedParams<M>
): SelectorResultsMap<M>;

export function useSelectors(selectors: SelectorsMap, ...params: any[]) {
  const props = params[0];

  const cacheRef = useRef<SelectorsCache | null>(null);

  let cache = cacheRef.current;
  let changed = false;

  if (cache === null) {
    const created: SelectorsCache = {
      keys: [],
      selectors: [],
      props,
      unfrozenProps: unfreezeProps(props),
      results: [],
      value: null,
      compute: (state, frame) => select(created, state, frame),
      name: () =>
        `{ ${created.keys
          .map(
            (key, index) =>
              `${key}: ${getSelectorName(created.selectors[index] as { name: string })}`,
          )
          .join(', ')} }`,
    };

    readSelectors(created, selectors);

    cache = cacheRef.current = created;
  } else {
    // An object literal is a new reference on every render, so the batch is
    // compared by content — the common case is the very same selectors.
    if (!hasSameSelectors(cache, selectors)) {
      readSelectors(cache, selectors);
      changed = true;
    }

    if (!shallowEqual(props, cache.props)) {
      cache.props = props;
      cache.unfrozenProps = unfreezeProps(props);
      changed = true;
    }
  }

  return useSubscriber(cache.compute, cache.name, changed) as Record<string, unknown>;
}
