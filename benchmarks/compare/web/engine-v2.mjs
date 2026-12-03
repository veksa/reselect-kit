import * as kit from 'kit-v2';
import { Provider } from 'react-redux';
export const engine = {
  name: 'v2',
  kit,
  Provider,
  createSelector: (inputs, fn) => kit.createSelector(inputs, fn),
  cached: (inputs, fn, keySelector) => kit.createCachedSelector(inputs, fn)({ keySelector }),
  chainOptions: undefined,
};
