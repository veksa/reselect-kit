import { useCallback, useContext, useRef, useSyncExternalStore } from 'react';
import { ReactReduxContext } from 'react-redux';
import { type Engine, engineOf, newSubscriber, type Subscriber } from './engine';

interface Cell {
  subscriber: Subscriber;
  engine: Engine;
  serverState: unknown;
  serverValue: unknown;
}

const NONE: unique symbol = Symbol('none');

const isDev = process.env.NODE_ENV !== 'production';

/**
 * The stack of the hook's call without its first line, for the watchdog's
 * report. Taken once per mounted hook, and only in development.
 */
const callSite = (): string | undefined => {
  const { stack } = new Error();

  return stack === undefined ? undefined : stack.split('\n').slice(1).join('\n');
};

/**
 * Reads the store through its engine: React re-renders the component when the
 * engine wakes the subscriber and its value changed.
 *
 * `compute` and `name` are taken once, so they read what they need through
 * the caller's own cell; `changed` says the computation reads something new
 * this render, such as other props, so the value is computed again.
 */
export const useSubscriber = (
  compute: Subscriber['compute'],
  name: Subscriber['name'],
  changed: boolean,
): unknown => {
  const context = useContext(ReactReduxContext);

  if (context === null) {
    throw new Error(
      'reselect-kit: could not find the react-redux context value; render the component inside a <Provider>.',
    );
  }

  const { store, getServerState } = context;
  const engine = engineOf(store);

  const cellRef = useRef<Cell | null>(null);
  let cell = cellRef.current;

  if (cell === null) {
    cell = cellRef.current = {
      subscriber: newSubscriber(compute, name, isDev ? callSite() : undefined),
      engine,
      serverState: NONE,
      serverValue: undefined,
    };
  } else if (changed || cell.engine !== engine) {
    // Another store: nothing computed for the previous one holds.
    cell.engine = engine;
    cell.subscriber.stale = true;
    cell.serverState = NONE;
  }

  const { subscriber } = cell;

  const subscribe = useCallback(
    (listener: () => void) => engine.subscribe(subscriber, listener),
    [engine, subscriber],
  );

  const getSnapshot = useCallback(() => engine.read(subscriber), [engine, subscriber]);

  const getServerSnapshot = useCallback(() => {
    const current = cellRef.current as Cell;
    const state = getServerState ? getServerState() : store.getState();

    // React reads the server snapshot more than once per render: computed once
    // per state.
    if (current.serverState !== state) {
      current.serverState = state;
      current.serverValue = current.subscriber.compute(state, null);
    }

    return current.serverValue;
  }, [getServerState, store]);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
};
