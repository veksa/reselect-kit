import { shallowEqual } from 'react-redux';
import { useRef } from 'react';
import { unfreezeProps } from '../_helpers/unfreezeProps';
import { getSelectorName } from '../_helpers/getSelectorName';
import { unwrap } from '../core/tracking';
import type { Frame } from '../core/tracking';
import { useSubscriber } from './useSubscriber';

type SelectorCache = {
  /** Whether props were passed at all: without, the selector gets `state` alone. */
  hasProps: boolean;
  props: unknown;
  unfrozenProps: unknown;
  selector: Function;
  compute: (state: unknown, frame: Frame | null) => unknown;
  name: () => string;
};

/**
 * Reads one selector from the store. Props are compared shallowly, so an inline
 * object literal does not invalidate the selector on every render.
 *
 * A single variadic signature covers both the plain and the parametric case:
 * `Params` is inferred from the selector itself and is empty when the selector
 * takes nothing but `state`, so the props argument is required exactly when the
 * selector declares one. `NoInfer` keeps the props argument out of that
 * inference -- otherwise an inline object literal would widen `Params` instead
 * of being checked against what the selector declares. It defaults to empty so
 * that `useSelector<State, Result>(selector)` -- the call site of the former
 * plain overload -- keeps compiling without spelling the tuple out.
 *
 * The component re-renders only when a part of the state the selector read
 * changed and the result with it: the hook records what the selector reads,
 * and a dispatch that leaves those parts alone does not run it. See
 * `engine.ts`.
 *
 * Use {@link useSelectors} to read several selectors through a single store
 * subscription.
 */
export function useSelector<S extends object, R, Params extends readonly any[] = []>(
  selector: (state: S, ...params: Params) => R,
  ...params: NoInfer<Params>
): R;

export function useSelector(selector: Function, ...params: any[]) {
  const props = params[0];

  // One ref cell instead of a memo-by-comparator hook, a `useMemo` and a
  // `useCallback`: every transition this hook cares about is an explicit
  // comparison it already performs.
  const cacheRef = useRef<SelectorCache | null>(null);

  let cache = cacheRef.current;
  let changed = false;

  if (cache === null) {
    const created: SelectorCache = {
      hasProps: params.length > 0,
      props,
      unfrozenProps: unfreezeProps(props),
      selector,
      // A selector read without props is called with `state` alone, so it
      // reaches the same cache entry as a call elsewhere written that way.
      compute: (state, frame) =>
        unwrap(
          created.hasProps
            ? created.selector(state, created.unfrozenProps)
            : created.selector(state),
          frame,
        ),
      name: () => getSelectorName(created.selector as { name: string }),
    };

    cache = cacheRef.current = created;
  } else {
    // A new-but-shallow-equal props object keeps the previous reference, so the
    // selector is not read again for renders that changed nothing.
    if (!shallowEqual(props, cache.props) || cache.hasProps !== params.length > 0) {
      cache.hasProps = params.length > 0;
      cache.props = props;
      cache.unfrozenProps = unfreezeProps(props);
      changed = true;
    }

    if (cache.selector !== selector) {
      cache.selector = selector;
      changed = true;
    }
  }

  return useSubscriber(cache.compute, cache.name, changed);
}
