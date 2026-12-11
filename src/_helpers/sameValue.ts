const keepsContentInSlots = (value: object): boolean =>
  value instanceof Map ||
  value instanceof Set ||
  value instanceof WeakMap ||
  value instanceof WeakSet ||
  value instanceof RegExp ||
  value instanceof Promise ||
  value instanceof ArrayBuffer ||
  ArrayBuffer.isView(value);

/**
 * The same value, or arrays, plain objects and instances of one class of the
 * same values a few levels down: what two runs of a function building a new
 * one on every run agree on. An instance is compared by its own fields, so two
 * equal numbers of a decimal library built apart agree; a date by its time.
 * Built-ins that keep their content out of their fields (maps, sets, typed
 * arrays) and an instance with no fields of its own agree only when they are
 * the same object.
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

  const proto: unknown = Object.getPrototypeOf(a);

  if (Object.getPrototypeOf(b) !== proto) {
    return false;
  }

  const plain = proto === Object.prototype || proto === null;

  if (!plain) {
    if (a instanceof Date) {
      return Object.is(a.getTime(), (b as Date).getTime());
    }

    if (keepsContentInSlots(a)) {
      return false;
    }
  }

  const keys = Object.keys(a);

  // Fields alone say nothing of an instance without any: its content is
  // elsewhere, private fields or a closure.
  if (!plain && keys.length === 0) {
    return false;
  }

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
