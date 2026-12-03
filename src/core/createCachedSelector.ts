/**
 * `createCachedSelector(inputs, combiner)(keySelector | options)`: the curried
 * form of {@link createSelector} with a required key selector.
 *
 * Key typing from re-reselect (https://github.com/toomuchdesign/re-reselect).
 * Copyright (c) Andrea Carraro. MIT License.
 */
import {
  type Combiner,
  type CreateSelectorOptions,
  createSelector,
  type InputParams,
  type InputState,
  type MemoizedSelector,
  type KeySelector,
} from './createSelector';
import type {
  GetParamsFromSelectors,
  GetStateFromSelectors,
  SelectorArray,
  SelectorResultArray,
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
> = MemoizedSelector<
  InputState<InputSelectors>,
  Result,
  CachedSelectorParams<InputSelectors, KeySelectorParams>,
  SelectorResultArray<InputSelectors>
> & {
  keySelector: KeySelector<InputState<InputSelectors>>;
};

/** The second call: a key selector, or options holding one. */
export type PolymorphicCachedOptions<
  InputSelectors extends SelectorArray,
  Result,
  KeySelectorParams extends readonly unknown[] = InputParams<InputSelectors>,
> =
  | ((state: GetStateFromSelectors<InputSelectors>, ...params: KeySelectorParams) => unknown)
  | CreateCachedSelectorOptions<InputSelectors, Result, KeySelectorParams>;

/**
 * The second call of `createCachedSelector(...)`.
 *
 * Both signatures default the key selector's params to the input selectors'
 * own. The argument always overrides the default, so it changes no inference;
 * it keeps the input selectors' props readable on the creator itself, apart
 * from the ones a key selector adds, which lint rules comparing the two rely
 * on.
 */
export type CachedSelectorFactory<InputSelectors extends SelectorArray, Result> = {
  <
    KeySelectorParams extends KeySelectorParamsConstraint<InputSelectors> = [
      ...InputParams<InputSelectors>,
    ],
  >(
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
