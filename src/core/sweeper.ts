/**
 * Time-based eviction shared by every selector with a `cacheLifetime`.
 *
 * One timer sweeps all registered caches every {@link SWEEP_INTERVAL}. Reads
 * stamp their entries with a coarse clock that only moves on a sweep, so a
 * cache hit reads a number instead of calling `Date.now()`. A read is
 * stamped with the time of the sweep before it, so an entry is dropped by
 * the first sweep after which it is certain to have gone unread for its
 * whole lifetime: that is the lifetime rounded up to whole intervals after
 * the read, or up to one interval later.
 */

/** A cache's sweep: drops what has expired and returns whether anything is left. */
export type Sweep = (now: number) => boolean;

export const SWEEP_INTERVAL = 10000;

const sweeps = new Set<Sweep>();

let clock = 0;
let started = false;

/** Whether `initGarbageCollector()` has started the sweeps. */
export const isCollecting = (): boolean => started;

/** The time of the last sweep, in milliseconds since the collector started. */
export const sweepClock = (): number => clock;

/**
 * Adds a cache to the sweeps. A cache that a sweep leaves empty is removed,
 * so a discarded selector stops being reachable from here; it registers again
 * when it next stores an entry.
 */
export const registerSweep = (sweep: Sweep): void => {
  sweeps.add(sweep);
};

/** Runs every registered sweep once, advancing the clock by one interval. */
export const runSweeps = (): void => {
  clock += SWEEP_INTERVAL;
  const now = clock;

  sweeps.forEach((sweep) => {
    if (!sweep(now)) {
      sweeps.delete(sweep);
    }
  });
};

const tick = () => {
  runSweeps();
  schedule();
};

const schedule = () => {
  const timer = globalThis.setTimeout(tick, SWEEP_INTERVAL) as unknown as { unref?: () => void };
  // Never keeps a Node process alive on its own.
  timer.unref?.();
};

/**
 * Starts the timer that evicts expired entries of selectors created with
 * `cacheLifetime`. Without it, nothing expires. Calling it again does nothing.
 */
export const initGarbageCollector = (): void => {
  if (started) {
    return;
  }

  started = true;
  schedule();
};
