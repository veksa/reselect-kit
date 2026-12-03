import * as kit from 'kit-v1';
import { createSelectorCreator, lruMemoize } from '@veksa/reselect';
import { createCachedSelector } from '@veksa/re-reselect';
import { Provider } from '@veksa/react-redux';
const selectorCreator = createSelectorCreator({ memoize: lruMemoize, argsMemoize: lruMemoize });
const cachedOptions = () => ({ selectorCreator, cacheObject: new kit.IntervalMapCache() });
export const engine = {
  name: 'v1-lru',
  kit,
  Provider,
  createSelector: (inputs, fn) => selectorCreator(inputs, fn),
  cached: (inputs, fn, keySelector) =>
    createCachedSelector(inputs, fn)({ ...cachedOptions(), keySelector }),
  chainOptions: { createSelectorOptions: cachedOptions },
};
