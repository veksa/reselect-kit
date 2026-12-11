import { describe, expect, test } from 'vitest';
import { sameValue, sameValueObject } from '../sameValue';

/** A decimal number the way such libraries keep one: sign, exponent, digits. */
class Decimal {
  constructor(
    public readonly s: number,
    public readonly e: number,
    public readonly c: number[],
  ) {}
}

class Price extends Decimal {}

class Hidden {
  readonly #value: number;

  constructor(value: number) {
    this.#value = value;
  }

  get value() {
    return this.#value;
  }
}

describe('sameValue', () => {
  test('compares plain objects and arrays by content', () => {
    expect(sameValue({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }, 3)).toBe(true);
    expect(sameValue({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] }, 3)).toBe(false);
    expect(sameValue({ a: 1 }, { a: 1, b: undefined }, 3)).toBe(false);
  });

  test('compares instances of one class by their fields', () => {
    expect(sameValue(new Decimal(1, 2, [1, 5]), new Decimal(1, 2, [1, 5]), 3)).toBe(true);
    expect(sameValue(new Decimal(1, 2, [1, 5]), new Decimal(1, 2, [1, 6]), 3)).toBe(false);
    expect(
      sameValue({ equity: new Decimal(1, 2, [1, 5]) }, { equity: new Decimal(1, 2, [1, 5]) }, 3),
    ).toBe(true);
  });

  test('tells apart instances of different classes with the same fields', () => {
    expect(sameValue(new Decimal(1, 2, [1]), new Price(1, 2, [1]), 3)).toBe(false);
    expect(sameValue(new Decimal(1, 2, [1]), { s: 1, e: 2, c: [1] }, 3)).toBe(false);
  });

  test('compares dates by their time', () => {
    expect(sameValue(new Date(5), new Date(5), 1)).toBe(true);
    expect(sameValue(new Date(5), new Date(6), 1)).toBe(false);
    expect(sameValue(new Date(NaN), new Date(NaN), 1)).toBe(true);
  });

  test('compares by identity what keeps its content out of its fields', () => {
    expect(sameValue(new Map([[1, 1]]), new Map([[1, 2]]), 3)).toBe(false);
    expect(sameValue(new Set([1]), new Set([1]), 3)).toBe(false);
    expect(sameValue(new Uint8Array([1]), new Uint8Array([1]), 3)).toBe(false);
    expect(sameValue(/a/, /a/, 3)).toBe(false);
    expect(sameValue(new Hidden(1), new Hidden(2), 3)).toBe(false);
  });

  test('compares symbol and non-enumerable fields', () => {
    const tag = Symbol('tag');
    const hidden = (value: number) => Object.defineProperty({}, 'hidden', { value });

    expect(sameValue({ [tag]: 1 }, { [tag]: 1 }, 2)).toBe(true);
    expect(sameValue({ [tag]: 1 }, { [tag]: 2 }, 2)).toBe(false);
    expect(sameValue({ [tag]: 1 }, {}, 2)).toBe(false);
    expect(sameValue(hidden(1), hidden(1), 2)).toBe(true);
    expect(sameValue(hidden(1), hidden(2), 2)).toBe(false);
  });

  test('stops at the depth it is given', () => {
    expect(sameValue(new Decimal(1, 2, [1]), new Decimal(1, 2, [1]), 1)).toBe(false);
    expect(sameValue(new Decimal(1, 2, [1]), new Decimal(1, 2, [1]), 2)).toBe(true);
  });

  describe('sameValueObject', () => {
    test('compares instances of one class by their fields', () => {
      expect(sameValueObject(new Decimal(1, 2, [1, 5]), new Decimal(1, 2, [1, 5]))).toBe(true);
      expect(sameValueObject(new Decimal(1, 2, [1, 5]), new Decimal(1, 2, [1, 6]))).toBe(false);
      expect(sameValueObject(new Decimal(1, 2, [1]), new Price(1, 2, [1]))).toBe(false);
      expect(sameValueObject(new Date(5), new Date(5))).toBe(true);
    });

    test('compares plain objects, arrays and fieldless instances by reference', () => {
      const object = { a: 1 };

      expect(sameValueObject({ a: 1 }, { a: 1 })).toBe(false);
      expect(sameValueObject(Object.assign(Object.create(null), { a: 1 }), { a: 1 })).toBe(false);
      expect(sameValueObject([1], [1])).toBe(false);
      expect(sameValueObject(new Hidden(1), new Hidden(1))).toBe(false);
      expect(sameValueObject(object, object)).toBe(true);
    });

    test('compares primitives and null as Object.is does', () => {
      expect(sameValueObject(1, 1)).toBe(true);
      expect(sameValueObject(NaN, NaN)).toBe(true);
      expect(sameValueObject(1, 2)).toBe(false);
      expect(sameValueObject(null, null)).toBe(true);
      expect(sameValueObject(new Decimal(1, 1, [1]), null)).toBe(false);
    });
  });
});
