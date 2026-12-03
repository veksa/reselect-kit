import { createSelector } from '../createSelector';
import { initGarbageCollector, runSweeps, SWEEP_INTERVAL } from '../sweeper';

// The garbage collector is not started until the last test: sweeps run by
// hand before it must find nothing registered.
test('keeps entries when the garbage collector was never started', () => {
  const value = createSelector(
    [(_: unknown, props: { id: number }) => props.id],
    (id) => ({ id }),
    { cacheLifetime: SWEEP_INTERVAL },
  );
  const state = {};
  const one = value(state, { id: 1 });

  value(state, { id: 2 });
  for (let i = 0; i < 5; i++) runSweeps();

  expect(value(state, { id: 1 })).toBe(one);
  expect(value.recomputations()).toBe(2);
});

test('puts entries created before the garbage collector started up for expiry on their next read', () => {
  const value = createSelector(
    [(_: unknown, props: { id: number }) => props.id],
    (id) => ({ id }),
    { cacheLifetime: SWEEP_INTERVAL },
  );
  const state = {};
  const one = value(state, { id: 1 });

  initGarbageCollector();
  expect(value(state, { id: 1 })).toBe(one);

  runSweeps();
  runSweeps();
  expect(value(state, { id: 1 })).not.toBe(one);
});
