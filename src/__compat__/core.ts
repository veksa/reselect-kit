/**
 * The selector core the compatibility suite runs against: reselect-kit's own
 * `createSelector` / `createCachedSelector`, configured with a result equality
 * that treats equal decimal values as the same result and a ten-second cache
 * lifetime. The scenarios and their recorded baseline do not depend on which
 * core is behind this file.
 */
import { createCachedSelector } from '../core/createCachedSelector';
import { createSelector } from '../core/createSelector';
import { ChainSelectorOptions } from '../createChainSelector';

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

export const selectorCreator: typeof createSelector = (inputs, combiner, options) =>
  createSelector(inputs, combiner, { resultEqualityCheck, ...options });

export const createDefaultCachedSelectorOptions = () => ({
  resultEqualityCheck,
  cacheLifetime: 10000,
});

export const defaultChainSelectorOptions: ChainSelectorOptions = {
  createSelectorOptions: createDefaultCachedSelectorOptions,
};

export { createCachedSelector };

export { Provider } from 'react-redux';
