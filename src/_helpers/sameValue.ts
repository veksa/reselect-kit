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

  // Symbol and non-enumerable fields too: what a class keeps there is part of
  // its value as much as the rest.
  const keys = Reflect.ownKeys(a);

  // Fields alone say nothing of an instance without any: its content is
  // elsewhere, private fields or a closure.
  if (!plain && keys.length === 0) {
    return false;
  }

  if (keys.length !== Reflect.ownKeys(b).length) {
    return false;
  }

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];

    if (
      !Object.prototype.hasOwnProperty.call(b, key) ||
      !sameValue(
        (a as Record<PropertyKey, unknown>)[key],
        (b as Record<PropertyKey, unknown>)[key],
        depth - 1,
      )
    ) {
      return false;
    }
  }

  return true;
};

/**
 * The result equality a selector uses when given none: two instances of one
 * class with the same fields, such as two equal numbers of a decimal library
 * or two dates of the same time, are the same value, and the previous one is
 * kept. Fields are compared a few levels down, beyond which they differ.
 * Plain objects and arrays, which a combiner builds anew as collections rather
 * than values, are compared by reference, as is a class that keeps its content
 * out of its fields; see {@link sameValue}. Anything is equal to itself.
 */
export const sameValueObject = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) {
    return true;
  }

  if (typeof a !== 'object' || a === null || Array.isArray(a)) {
    return false;
  }

  const proto: unknown = Object.getPrototypeOf(a);

  if (proto === Object.prototype || proto === null) {
    return false;
  }

  return sameValue(a, b, 4);
};
