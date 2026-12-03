import * as kit from 'kit-v1';
import { createSelector } from '@veksa/reselect';
import { createCachedSelector } from '@veksa/re-reselect';
import { Provider } from '@veksa/react-redux';
export const engine = {
  name: 'v1-weakmap',
  kit,
  Provider,
  createSelector: (inputs, fn) => createSelector(inputs, fn),
  cached: (inputs, fn, keySelector) => createCachedSelector(inputs, fn)({ keySelector }),
  chainOptions: undefined,
};
