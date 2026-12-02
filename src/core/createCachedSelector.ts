/**
 * `createCachedSelector(inputs, combiner)(keySelector | options)`: the curried
 * form of {@link createSelector} with a required key selector.
 *
 * The key-related types below are adapted from re-reselect.
 *
 * Copyright (c) Andrea Carraro
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
 * FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
 * IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
import {
  type Combiner,
  type CreateSelectorOptions,
  createSelector,
  type InputParams,
  type KeySelector,
  type OutputSelector,
} from './createSelector';
import type {
  GetParamsFromSelectors,
  GetStateFromSelectors,
  IsAny,
  Selector,
  SelectorArray,
} from './types';

/** A key selector typed with the parameters of the input selectors. */
export type TypedKeySelector<InputSelectors extends SelectorArray> = (
  state: GetStateFromSelectors<InputSelectors>,
  ...params: GetParamsFromSelectors<InputSelectors>
) => unknown;

/**
 * The params a key selector may declare: those of the input selectors, then
 * anything further — a cache dimension the input selectors know nothing
 * about, such as `(state, props) => props.itemId` over inputs reading `state`
 * alone. Constraining the params tuple rather than the function keeps an
 * unannotated extra param `unknown` instead of `any`, while a param that
 * contradicts an input selector's is still rejected.
 */
type KeySelectorParamsConstraint<InputSelectors extends SelectorArray> = [
  ...InputParams<InputSelectors>,
  ...unknown[],
];

/**
 * The arguments of the finished selector: the input selectors' params merged
 * with the extra ones the key selector declares, since both receive the same
 * arguments.
 */
export type CachedSelectorParams<
  InputSelectors extends SelectorArray,
  KeySelectorParams extends readonly unknown[],
> = [GetParamsFromSelectors<InputSelectors>] extends [never]
  ? KeySelectorParams
  : GetParamsFromSelectors<
      [
        ...InputSelectors,
        (state: GetStateFromSelectors<InputSelectors>, ...params: KeySelectorParams) => unknown,
      ]
    >;

/** Builds the key selector from the selector's inputs, combiner and given key selector. */
export type KeySelectorCreator<InputSelectors extends SelectorArray, Result> = (selectorInputs: {
  inputSelectors: InputSelectors;
  resultFunc: Combiner<InputSelectors, Result>;
  keySelector?: TypedKeySelector<InputSelectors>;
}) => TypedKeySelector<InputSelectors>;

export type CreateCachedSelectorOptions<
  InputSelectors extends SelectorArray,
  Result,
  KeySelectorParams extends readonly unknown[] = InputParams<InputSelectors>,
> = Omit<CreateSelectorOptions<Result>, 'keySelector'> & {
  keySelector?: (
    state: GetStateFromSelectors<InputSelectors>,
    ...params: KeySelectorParams
  ) => unknown;
  keySelectorCreator?: KeySelectorCreator<InputSelectors, Result>;
};

/** A selector made by {@link createCachedSelector}. */
export type OutputCachedSelector<
  InputSelectors extends SelectorArray,
  Result,
  KeySelectorParams extends readonly unknown[] = InputParams<InputSelectors>,
> = Selector<
  GetStateFromSelectors<InputSelectors>,
  Result,
  CachedSelectorParams<InputSelectors, KeySelectorParams>
> &
  Pick<OutputSelector<InputSelectors, Result>, 'resultFunc' | 'dependencies' | 'recomputations'> & {
    keySelector: KeySelector<GetStateFromSelectors<InputSelectors>>;
  };

/** The second call: a key selector, or options holding one. */
export type PolymorphicCachedOptions<
  InputSelectors extends SelectorArray,
  Result,
  KeySelectorParams extends readonly unknown[] = InputParams<InputSelectors>,
> =
  | ((state: GetStateFromSelectors<InputSelectors>, ...params: KeySelectorParams) => unknown)
  | CreateCachedSelectorOptions<InputSelectors, Result, KeySelectorParams>;

type StateOfSelector<S> = S extends (state: infer State, ...args: any[]) => any ? State : never;

type AnyStateFlags<InputSelectors extends SelectorArray> =
  InputSelectors[number] extends infer InputSelector
    ? InputSelector extends unknown
      ? IsAny<StateOfSelector<InputSelector>>
      : never
    : never;

/**
 * `true` when some input selectors declare a concrete `state` and others fall
 * back to an implicit `any`, which would silently turn the combiner's
 * arguments and the result into `any`.
 */
export type HasMixedAnyState<InputSelectors extends SelectorArray> =
  true extends AnyStateFlags<InputSelectors>
    ? false extends AnyStateFlags<InputSelectors>
      ? true
      : false
    : false;

export type ImplicitAnyStateError =
  'Some input selectors have an implicitly `any` state while others are typed, so the combiner arguments and the result silently degrade to `any`. Annotate `state` on every input selector.';

/** The second call of `createCachedSelector(...)`. */
export type CachedSelectorFactory<InputSelectors extends SelectorArray, Result> =
  HasMixedAnyState<InputSelectors> extends true
    ? (error: ImplicitAnyStateError) => never
    : {
        <KeySelectorParams extends KeySelectorParamsConstraint<InputSelectors>>(
          keySelector: (
            state: GetStateFromSelectors<InputSelectors>,
            ...params: KeySelectorParams
          ) => unknown,
        ): OutputCachedSelector<InputSelectors, Result, KeySelectorParams>;

        <
          KeySelectorParams extends KeySelectorParamsConstraint<InputSelectors> = [
            ...InputParams<InputSelectors>,
          ],
        >(
          options: CreateCachedSelectorOptions<InputSelectors, Result, KeySelectorParams>,
        ): OutputCachedSelector<InputSelectors, Result, KeySelectorParams>;
      };

/**
 * Creates a selector with a cache entry per key, the key chosen by a key
 * selector given in a second call. Each entry is memoized as in
 * {@link createSelector}; calls whose keys are equal share one entry.
 */
export function createCachedSelector<InputSelectors extends SelectorArray, Result>(
  inputSelectors: [...InputSelectors],
  combiner: Combiner<InputSelectors, Result>,
): CachedSelectorFactory<InputSelectors, Result>;

export function createCachedSelector(
  inputSelectors: SelectorArray,
  combiner: (...args: any[]) => unknown,
): any {
  return (polymorphicOptions: PolymorphicCachedOptions<SelectorArray, unknown, any[]>) => {
    const options: CreateCachedSelectorOptions<SelectorArray, unknown, any[]> =
      typeof polymorphicOptions === 'function'
        ? { keySelector: polymorphicOptions }
        : polymorphicOptions;

    const { keySelectorCreator, resultEqualityCheck, cacheLifetime } = options;

    const keySelector =
      keySelectorCreator === undefined
        ? options.keySelector
        : keySelectorCreator({
            inputSelectors,
            resultFunc: combiner,
            keySelector: options.keySelector as TypedKeySelector<SelectorArray> | undefined,
          });

    if (typeof keySelector !== 'function') {
      throw new TypeError(
        'createCachedSelector: missing `keySelector`; pass a key selector, or options with a `keySelector` or a `keySelectorCreator`.',
      );
    }

    return createSelector([...inputSelectors], combiner, {
      keySelector,
      resultEqualityCheck,
      cacheLifetime,
    });
  };
}
