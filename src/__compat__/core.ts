/**
 * The selector core the compatibility suite runs against.
 *
 * Today reselect-kit leans on reselect + re-reselect for memoization and keyed
 * caching, so this module re-exports them, configured with a size-1 argument
 * cache and a size-1 result cache (`lruMemoize` for both), and a result
 * equality that treats equal decimal values as the same result. When the core moves into reselect-kit,
 * only this file changes — the scenarios and their recorded baseline do not.
 */
import { createCachedSelector } from '@veksa/re-reselect';
import { createSelectorCreator, lruMemoize } from '@veksa/reselect';
import { ChainSelectorOptions } from '../createChainSelector';
import { IntervalMapCache } from '../cache/intervalMapCache';

/** A value object with its own equality, standing in for a decimal type. */
export class Decimal {
  constructor(public readonly value: string) {}

  eq(other: Decimal) {
    return Number(this.value) === Number(other.value);
  }

  toString() {
    return this.value;
  }
}

const resultEqualityCheck = (a: unknown, b: unknown) => {
  if (a instanceof Decimal && b instanceof Decimal) {
    return a.eq(b);
  }

  return a === b;
};

export const selectorCreator = createSelectorCreator({
  devModeChecks: {
    inputStabilityCheck: 'never',
    identityFunctionCheck: 'never',
  },
  memoize: lruMemoize,
  argsMemoize: lruMemoize,
  memoizeOptions: { resultEqualityCheck },
});

export const createDefaultCachedSelectorOptions = () => ({
  selectorCreator,
  cacheObject: new IntervalMapCache(),
});

export const defaultChainSelectorOptions: ChainSelectorOptions = {
  createSelectorOptions: createDefaultCachedSelectorOptions,
};

export { createCachedSelector };

export { Provider } from '@veksa/react-redux';
