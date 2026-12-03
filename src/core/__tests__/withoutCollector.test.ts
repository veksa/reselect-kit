import { createSelector } from '../createSelector';
import { runSweeps, SWEEP_INTERVAL } from '../sweeper';

// This file never calls initGarbageCollector(): sweeps run here by hand must
// find nothing registered.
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
