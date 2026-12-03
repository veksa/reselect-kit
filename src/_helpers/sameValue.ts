/**
 * The same value, or arrays and plain objects of the same values a few levels
 * down: what two runs of a function building a new one on every run agree on.
 */
export const sameValue = (a: unknown, b: unknown, depth: number): boolean => {
  if (Object.is(a, b)) {
    return true;
  }

  if (depth === 0 || typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }

  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) {
      return false;
    }

    for (let i = 0; i < a.length; i++) {
      if (!sameValue(a[i], b[i], depth - 1)) {
        return false;
      }
    }

    return true;
  }

  const proto = Object.getPrototypeOf(a);

  if ((proto !== Object.prototype && proto !== null) || Object.getPrototypeOf(b) !== proto) {
    return false;
  }

  const keys = Object.keys(a);

  if (keys.length !== Object.keys(b).length) {
    return false;
  }

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];

    if (
      !Object.prototype.hasOwnProperty.call(b, key) ||
      !sameValue(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
        depth - 1,
      )
    ) {
      return false;
    }
  }

  return true;
};
