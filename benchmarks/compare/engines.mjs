// The selector stacks under comparison, behind one interface.
//   v1-weakmap: reselect-kit 1.1.4 on reselect 5 + re-reselect with their defaults (weakMapMemoize, FlatObjectCache)
//   v1-lru:     reselect-kit 1.1.4 configured with lruMemoize and IntervalMapCache
//   v2:         reselect-kit from this checkout, with its own core
export async function loadEngine(name) {
  if (name === 'v2') {
    const kit = await import('kit-v2');
    const { Provider } = await import('react-redux');
    return {
      name,
      kit,
      Provider,
      createSelector: (inputs, fn) => kit.createSelector(inputs, fn),
      cached: (inputs, fn, keySelector) => kit.createCachedSelector(inputs, fn)({ keySelector }),
      chainOptions: undefined,
    };
  }

  const kit = await import('kit-v1');
  const reselect = await import('@veksa/reselect');
  const { createCachedSelector } = await import('@veksa/re-reselect');
  const { Provider } = await import('@veksa/react-redux');

  if (name === 'v1-weakmap') {
    return {
      name,
      kit,
      Provider,
      createSelector: (inputs, fn) => reselect.createSelector(inputs, fn),
      cached: (inputs, fn, keySelector) => createCachedSelector(inputs, fn)({ keySelector }),
      chainOptions: undefined,
    };
  }

  if (name === 'v1-lru') {
    const selectorCreator = reselect.createSelectorCreator({
      memoize: reselect.lruMemoize,
      argsMemoize: reselect.lruMemoize,
    });
    const cachedOptions = () => ({ selectorCreator, cacheObject: new kit.IntervalMapCache() });
    return {
      name,
      kit,
      Provider,
      createSelector: (inputs, fn) => selectorCreator(inputs, fn),
      cached: (inputs, fn, keySelector) =>
        createCachedSelector(inputs, fn)({ ...cachedOptions(), keySelector }),
      chainOptions: { createSelectorOptions: cachedOptions },
    };
  }

  throw new Error(`unknown engine ${name}`);
}
