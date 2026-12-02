import { createSelector } from './core/createSelector';
import type { Selector, SelectorResultsMap, SelectorsObject } from './core/types';
import type { MergedParams, MergedState } from './types';

/**
 * Builds a selector returning an object with the results of the given
 * selectors under their keys, through `selectorCreator`.
 */
export function createStructuredSelector<M extends SelectorsObject>(
  selectors: M,
  selectorCreator?: (inputs: any[], combiner: (...results: unknown[]) => unknown) => unknown,
): Selector<MergedState<M>, SelectorResultsMap<M>, MergedParams<M>>;

export function createStructuredSelector(
  selectors: SelectorsObject,
  selectorCreator: (
    inputs: any[],
    combiner: (...results: unknown[]) => unknown,
  ) => unknown = createSelector,
): any {
  const keys = Object.keys(selectors);
  const inputs = keys.map((key) => selectors[key]);

  return selectorCreator(inputs, (...results: unknown[]) => {
    const structure: Record<string, unknown> = {};

    for (let i = 0; i < keys.length; i++) {
      structure[keys[i]] = results[i];
    }

    return structure;
  });
}
