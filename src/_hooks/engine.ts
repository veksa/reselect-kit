import { sameValue } from '../_helpers/sameValue';
import { sweepClock } from '../core/sweeper';
import {
  type Deps,
  type Frame,
  type Path,
  finish,
  forEachPath,
  newFrame,
  proxyState,
  tracking,
} from '../core/tracking';

/**
 * Wakes only the hooks whose part of the state changed.
 *
 * Every hook of a store hangs in one tree of state paths, at the paths its
 * last read recorded. The engine subscribes to the store once; after a
 * dispatch it walks the tree against the old and the new state and goes into
 * a branch only where the reference changed, so the cost is the number of
 * changed parts anyone reads plus the hooks hanging there, not the number of
 * hooks. A hook whose read could not be followed hangs at the root, and is
 * woken by every change, as every hook was before.
 */

/** A hook reading the store. */
export interface Subscriber {
  /**
   * Computes the hook's value. Given a frame, it reads the proxy of the state
   * it is handed and returns what it computed with no proxy left in it.
   */
  compute: (state: unknown, frame: Frame | null) => unknown;
  /** The selector, for what the watchdog reports. */
  name: () => string;
  /**
   * In development, the stack where the hook created the subscriber: the
   * watchdog names the component's call, since a selector built inline has
   * no name of its own.
   */
  origin: string | undefined;
  value: unknown;
  /** The state the value was computed for. */
  state: unknown;
  /** A part of the state the value was computed from changed since. */
  dirty: boolean;
  /** The computation changed since the value, such as new props. */
  stale: boolean;
  /**
   * The walk of the tree that last woke it. Being dirty does not say its
   * listener was called: a value computed on a state the tree was not walked
   * to yet is dirty too, and its listener still has to hear of the next change.
   */
  woken: number;
  /** The watchdog found a read the tracking missed: hang at the root. */
  untrackable: boolean;
  /** The sweep clock when `value` was computed; a sweep since may have dropped the entries it came from. */
  computedAt: number;
  /**
   * Its reads are tracked. Until then it is computed as without tracking and
   * hangs at the root; it is moved to its paths when the main thread is idle.
   */
  tracked: boolean;
  /** Waiting in the engine's queue to be tracked. */
  queued: boolean;
  listener: (() => void) | null;
  /** The paths the value was computed from, until the subscriber hangs at them. */
  deps: Deps | null;
  /** Where the subscriber hangs in the tree. */
  nodes: Node[];
  /** Its place in the engine's list, -1 when not subscribed. */
  index: number;
}

interface Node {
  readonly parent: Node | null;
  readonly key: PropertyKey;
  /** One child on its own, as most nodes have; a map for more. */
  children: Node | Map<PropertyKey, Node> | null;
  /** One subscriber on its own, as most nodes have; a set for more. */
  subscribers: Subscriber | Set<Subscriber> | null;
  /** The check that last counted the node, so a path met twice counts once. */
  mark: number;
}

interface Store {
  getState(): unknown;
  subscribe(listener: () => void): () => void;
}

const NONE: unique symbol = Symbol('none');

const isDev = process.env.NODE_ENV !== 'production';

/**
 * How many subscribers the watchdog checks per dispatch, among those the
 * dispatch did not wake. Each check runs the subscriber's selector on the raw
 * state and compares, so it costs a selector read.
 */
let watchdogSample = isDev ? 4 : 1;

/** How long a slice of tracking runs at most, in ms. */
const PROMOTE_SLICE = 5;

/**
 * How deep the watchdog compares a value computed before the last sweep: the
 * entries it came from may be gone, and a value built again is new all the way
 * down to its rows.
 */
const SWEPT_DEPTH = 16;

const now = () => performance.now();

/**
 * Runs a function in a task of its own, after what is queued already. Only
 * used within an idle period, so only where `requestIdleCallback` exists; the
 * channel is made on first use, so it never keeps a Node process alive.
 */
let channel: MessageChannel | null = null;
const tasks: (() => void)[] = [];

const scheduleTask = (fn: () => void) => {
  if (typeof MessageChannel !== 'function') {
    setTimeout(fn, 0);
    return;
  }

  if (channel === null) {
    channel = new MessageChannel();
    channel.port1.onmessage = () => (tasks.shift() as () => void)();
  }

  tasks.push(fn);
  channel.port2.postMessage(null);
};

const scheduleIdle: (fn: (deadline: IdleDeadline | undefined) => void) => void =
  typeof requestIdleCallback === 'function'
    ? (fn) => requestIdleCallback(fn, { timeout: 1000 })
    : (fn) => setTimeout(() => fn(undefined), 0);

/**
 * Whether new subscribers are tracked from their first read instead of once
 * the main thread is idle; for tests.
 */
let eager = false;

export const setEagerTracking = (value: boolean): void => {
  eager = value;
};

/** Sets how many subscribers the watchdog checks per dispatch; for tests. */
export const setWatchdogSample = (sample: number): void => {
  watchdogSample = sample;
};

const childOf = (value: unknown, key: PropertyKey): unknown =>
  (typeof value === 'object' && value !== null) || typeof value === 'function'
    ? (value as Record<PropertyKey, unknown>)[key]
    : undefined;

/** The watchdog reports each call site once; without one, each selector name. */
const reported = new Set<string>();

/**
 * Where two values first differ, as a path such as `.rows[2].title`, looking
 * `depth` levels down; an empty path when the values themselves differ.
 */
const differenceAt = (a: unknown, b: unknown, depth: number): string => {
  if (
    depth === 0 ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    a === null ||
    b === null ||
    Array.isArray(a) !== Array.isArray(b)
  ) {
    return '';
  }

  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);

  for (const key of keys) {
    const x = (a as Record<string, unknown>)[key];
    const y = (b as Record<string, unknown>)[key];

    if (!sameValue(x, y, depth - 1)) {
      const step = Array.isArray(a) ? `[${key}]` : `.${key}`;

      return step + differenceAt(x, y, depth - 1);
    }
  }

  return '';
};

const childNode = (node: Node, key: PropertyKey): Node | undefined => {
  const { children } = node;

  if (children === null) {
    return undefined;
  }

  if (children instanceof Map) {
    return children.get(key);
  }

  return children.key === key ? children : undefined;
};

const addChild = (node: Node, child: Node) => {
  const { children } = node;

  if (children === null) {
    node.children = child;
  } else if (children instanceof Map) {
    children.set(child.key, child);
  } else {
    node.children = new Map([
      [children.key, children],
      [child.key, child],
    ]);
  }
};

const removeChild = (node: Node, child: Node) => {
  const { children } = node;

  if (children === child) {
    node.children = null;
  } else if (children instanceof Map) {
    children.delete(child.key);

    if (children.size === 0) {
      node.children = null;
    }
  }
};

/** Counts the walks of every engine's tree; 0 is none. */
let walks = 0;

/** Counts the checks of whether a subscriber already hangs at its paths. */
let marks = 0;

const holds = (node: Node, subscriber: Subscriber): boolean => {
  const { subscribers } = node;

  return subscribers === subscriber || (subscribers instanceof Set && subscribers.has(subscriber));
};

const wake = (subscriber: Subscriber, woken: Subscriber[]) => {
  subscriber.dirty = true;

  if (subscriber.woken !== walks) {
    subscriber.woken = walks;
    woken.push(subscriber);
  }
};

export class Engine {
  private readonly root: Node = {
    parent: null,
    key: '',
    children: null,
    subscribers: null,
    mark: 0,
  };

  /** The state the tree was last walked to. */
  private current: unknown = NONE;

  private readonly subscribers: Subscriber[] = [];

  private unsubscribe: (() => void) | null = null;

  /** The next subscriber the watchdog checks. */
  private cursor = 0;

  private flushing = false;

  /** Subscribers waiting to be tracked, from `head` on. */
  private queue: Subscriber[] = [];

  private head = 0;

  private scheduled = false;

  /** Tracking the queue: not a render, so a subscriber's paths are replaced. */
  private promoting = false;

  constructor(private readonly store: Store) {}

  getState(): unknown {
    return this.store.getState();
  }

  /**
   * The subscriber's value for the current state: the one it has when no part
   * of the state it read has changed, otherwise a newly computed one.
   */
  read(subscriber: Subscriber): unknown {
    const state = this.store.getState();

    if (!subscriber.stale && !subscriber.dirty && subscriber.state === state) {
      return subscriber.value;
    }

    // A subscriber in the tree, not woken since its value was computed, and
    // with the tree walked up to this state, has a value that still holds.
    if (
      !subscriber.stale &&
      !subscriber.dirty &&
      subscriber.index !== -1 &&
      state === this.current
    ) {
      subscriber.state = state;
      return subscriber.value;
    }

    return this.compute(subscriber, state);
  }

  private compute(subscriber: Subscriber, state: unknown): unknown {
    if (!subscriber.tracked) {
      return this.computeUntracked(subscriber, state);
    }

    const frame = newFrame();
    const previous = tracking.frame;

    tracking.frame = frame;

    let value: unknown;

    try {
      value = subscriber.compute(proxyState(state), frame);
    } finally {
      tracking.frame = previous;
    }

    const deps = finish(frame);

    subscriber.value = value;
    subscriber.computedAt = sweepClock();
    subscriber.deps = deps;
    subscriber.state = state;
    subscriber.dirty = false;
    subscriber.stale = false;

    if (subscriber.index !== -1) {
      this.hang(subscriber, deps, !this.flushing && !this.promoting);
      // Hung: kept, they would hold every path once more per subscriber.
      subscriber.deps = null;
    }

    return value;
  }

  /** As without tracking: the subscriber depends on the whole state. */
  private computeUntracked(subscriber: Subscriber, state: unknown): unknown {
    const value = subscriber.compute(state, null);

    subscriber.value = value;
    subscriber.computedAt = sweepClock();
    subscriber.state = state;
    subscriber.dirty = false;
    subscriber.stale = false;

    return value;
  }

  /**
   * Tracks the waiting subscribers while the main thread is idle, a few
   * milliseconds at a time: mounting computes each one as without tracking,
   * at the cost it had before, and the reads are recorded afterwards.
   */
  private schedule() {
    if (this.scheduled) {
      return;
    }

    this.scheduled = true;
    scheduleIdle((deadline) => {
      this.scheduled = false;
      this.promote(deadline);
    });
  }

  private promote(deadline: IdleDeadline | undefined, slice = PROMOTE_SLICE) {
    const start = now();
    // Short slices even in a long idle period: input arriving meanwhile waits
    // for the slice to end. A main thread never idle still gets a slice when
    // the callback times out.
    const hasTime = () =>
      now() - start < slice &&
      (deadline === undefined || deadline.didTimeout || deadline.timeRemaining() > 1);

    // A dispatch the tree has not been walked to yet: track once it is. The
    // flush that walks it asks for the next slice. Asking for one here instead
    // spins wherever idle callbacks run back to back: React Native runs them in
    // one turn of its event loop, so a store that notifies on the next frame
    // never gets that frame, and neither does any timer.
    if (this.store.getState() !== this.current || this.flushing) {
      if (this.unsubscribe === null) {
        // Nobody subscribed any more, so no flush is coming: nothing to track.
        this.queue = [];
        this.head = 0;
      }

      return;
    }

    this.promoting = true;

    try {
      while (this.head < this.queue.length && hasTime()) {
        const subscriber = this.queue[this.head++];

        subscriber.queued = false;

        if (subscriber.index === -1 || subscriber.tracked || subscriber.untrackable) {
          continue;
        }

        subscriber.tracked = true;

        // A value that is computed again anyway is tracked then.
        if (subscriber.stale || subscriber.dirty) {
          continue;
        }

        const previous = subscriber.value;

        try {
          this.compute(subscriber, this.current);
        } catch {
          // Left at the root; the component reads the selector again when it
          // renders, and the error surfaces there if it is real.
          subscriber.dirty = true;
          continue;
        }

        if (!Object.is(previous, subscriber.value)) {
          subscriber.listener?.();
        }
      }
    } finally {
      this.promoting = false;
    }

    if (this.head < this.queue.length) {
      // Time left in this idle period: the next slice as a task of its own,
      // so input that arrived meanwhile is handled in between.
      if (deadline !== undefined && deadline.timeRemaining() > PROMOTE_SLICE) {
        this.scheduled = true;
        scheduleTask(() => {
          this.scheduled = false;
          this.promote(deadline);
        });
      } else {
        this.schedule();
      }
    } else {
      this.queue = [];
      this.head = 0;
    }
  }

  /** Tracks every waiting subscriber now; for tests. */
  promoteAll(): void {
    this.promote(undefined, Infinity);
  }

  subscribe(subscriber: Subscriber, listener: () => void): () => void {
    subscriber.listener = listener;
    subscriber.index = this.subscribers.length;
    this.subscribers.push(subscriber);

    if (this.unsubscribe === null) {
      this.current = this.store.getState();
      this.unsubscribe = this.store.subscribe(() => this.flush());
    }

    if (subscriber.deps === null) {
      // Not computed yet, computed as without tracking, or subscribed before:
      // the paths were let go once hung. The first change wakes it, and the
      // computation then hangs it at its paths again.
      this.hangAtRoot(subscriber);
    } else {
      this.hang(subscriber, subscriber.deps, false);
      subscriber.deps = null;
    }

    if (subscriber.state !== this.current) {
      subscriber.dirty = true;
    }

    if (!subscriber.tracked && !subscriber.queued && !subscriber.untrackable) {
      subscriber.queued = true;
      this.queue.push(subscriber);
      this.schedule();
    }

    return () => this.remove(subscriber);
  }

  private remove(subscriber: Subscriber) {
    const { index } = subscriber;

    if (index === -1) {
      return;
    }

    const last = this.subscribers.pop() as Subscriber;

    if (last !== subscriber) {
      this.subscribers[index] = last;
      last.index = index;
    }

    subscriber.index = -1;
    subscriber.listener = null;
    this.unhang(subscriber);

    if (this.subscribers.length === 0 && this.unsubscribe !== null) {
      this.unsubscribe();
      this.unsubscribe = null;
      this.current = NONE;
    }
  }

  /**
   * Hangs the subscriber at its paths. A computation in progress during a
   * render may be thrown away, so there the subscriber only gains paths: the
   * ones of the value that will be committed are among them. Elsewhere it
   * hangs at exactly the paths of its value.
   */
  private hang(subscriber: Subscriber, deps: Deps, keep: boolean) {
    // Most computations read the paths the previous one did: the subscriber
    // stays where it hangs, with no node taken down and put back.
    if (!subscriber.untrackable && !deps.unknown && this.hangsAt(subscriber, deps)) {
      return;
    }

    if (!keep) {
      this.unhang(subscriber);
    }

    let paths = 0;

    if (!subscriber.untrackable && !deps.unknown) {
      forEachPath(deps, (path) => {
        this.add(subscriber, path);
        paths++;
      });
    }

    // Nothing recorded: the read may have gone past the tracking, so the
    // subscriber depends on the whole state, which costs it a cheap read per
    // dispatch at most.
    if (paths === 0) {
      this.hangAtRoot(subscriber);
    }
  }

  /** Whether the subscriber hangs at exactly these paths, and nowhere else. */
  private hangsAt(subscriber: Subscriber, deps: Deps): boolean {
    const mark = ++marks;
    let count = 0;
    let same = true;

    forEachPath(deps, (path) => {
      if (!same) {
        return;
      }

      let node: Node | undefined = this.root;

      for (let i = 0; i < path.length && node !== undefined; i++) {
        node = childNode(node, path[i]);
      }

      if (node === undefined || !holds(node, subscriber)) {
        same = false;
      } else if (node.mark !== mark) {
        node.mark = mark;
        count++;
      }
    });

    return same && count > 0 && count === subscriber.nodes.length;
  }

  private hangAtRoot(subscriber: Subscriber) {
    this.add(subscriber, []);
  }

  private add(subscriber: Subscriber, path: Path) {
    let node = this.root;

    for (let i = 0; i < path.length; i++) {
      const key = path[i];
      let child = childNode(node, key);

      if (child === undefined) {
        child = { parent: node, key, children: null, subscribers: null, mark: 0 };
        addChild(node, child);
      }

      node = child;
    }

    const { subscribers } = node;

    if (subscribers === null) {
      node.subscribers = subscriber;
    } else if (subscribers instanceof Set) {
      if (subscribers.has(subscriber)) {
        return;
      }

      subscribers.add(subscriber);
    } else if (subscribers === subscriber) {
      return;
    } else {
      node.subscribers = new Set([subscribers, subscriber]);
    }

    subscriber.nodes.push(node);
  }

  private unhang(subscriber: Subscriber) {
    const { nodes } = subscriber;

    for (let i = 0; i < nodes.length; i++) {
      let node: Node | null = nodes[i];

      const { subscribers } = node;

      if (subscribers === subscriber) {
        node.subscribers = null;
      } else if (subscribers instanceof Set) {
        subscribers.delete(subscriber);

        if (subscribers.size === 0) {
          node.subscribers = null;
        }
      }

      // Drops the branch the subscriber was the last one in.
      while (
        node !== null &&
        node.parent !== null &&
        node.subscribers === null &&
        node.children === null
      ) {
        removeChild(node.parent, node);
        node = node.parent;
      }
    }

    subscriber.nodes = [];
  }

  /** Walks the tree to the store's state and wakes the subscribers whose part changed. */
  flush(): void {
    if (this.flushing) {
      return;
    }

    this.flushing = true;

    try {
      let next = this.store.getState();

      while (next !== this.current) {
        const previous = this.current;
        const woken: Subscriber[] = [];

        this.current = next;
        walks++;
        this.walk(this.root, previous, next, woken);
        this.watch(next, woken);

        for (let i = 0; i < woken.length; i++) {
          woken[i].listener?.();
        }

        next = this.store.getState();
      }
    } finally {
      this.flushing = false;
    }

    // Tracking that waited for this walk (see `promote`).
    if (this.head < this.queue.length) {
      this.schedule();
    }
  }

  private walk(node: Node, previous: unknown, next: unknown, woken: Subscriber[]) {
    if (previous === next) {
      return;
    }

    const { subscribers } = node;

    if (subscribers instanceof Set) {
      subscribers.forEach((subscriber) => wake(subscriber, woken));
    } else if (subscribers !== null) {
      wake(subscribers, woken);
    }

    const { children } = node;

    if (children instanceof Map) {
      children.forEach((child, key) => {
        this.walk(child, childOf(previous, key), childOf(next, key), woken);
      });
    } else if (children !== null) {
      this.walk(children, childOf(previous, children.key), childOf(next, children.key), woken);
    }
  }

  /**
   * The watchdog: checks a few subscribers the dispatch did not wake by
   * reading their selectors on the raw state. A different value means the
   * tracking missed a read — the selector reads the state some other way —
   * and the subscriber is moved to the root, where it no longer depends on
   * the tracking. A selector that returns a new value on every call is told
   * apart by a second read and left as it is.
   */
  private watch(state: unknown, woken: Subscriber[]) {
    const { subscribers } = this;
    let checks = Math.min(watchdogSample, subscribers.length);

    for (let tries = subscribers.length; checks > 0 && tries > 0; tries--) {
      if (this.cursor >= subscribers.length) {
        this.cursor = 0;
      }

      const subscriber = subscribers[this.cursor++];

      if (subscriber.dirty || subscriber.stale || subscriber.state === NONE) {
        continue;
      }

      checks--;

      let value: unknown;

      try {
        value = subscriber.compute(state, null);
      } catch {
        // The component reads the selector again when it renders, and the
        // error surfaces there if it is real.
        continue;
      }

      // The same content counts as the same value: a memoized selector whose
      // cache dropped its entry builds an equal object again, and what the
      // component shows still holds.
      // After a sweep the whole value may have been built again, rows and all,
      // so it is compared as deep as a screen's list goes.
      const depth = subscriber.computedAt === sweepClock() ? 3 : SWEPT_DEPTH;

      if (sameValue(value, subscriber.value, depth)) {
        continue;
      }

      if (!Object.is(value, subscriber.compute(state, null))) {
        continue;
      }

      // Back to the root, computed as without tracking from now on.
      subscriber.untrackable = true;
      subscriber.tracked = false;
      this.unhang(subscriber);
      this.hangAtRoot(subscriber);
      wake(subscriber, woken);

      if (isDev) {
        const name = subscriber.name();
        const { origin } = subscriber;
        const key = origin ?? name;

        if (!reported.has(key)) {
          reported.add(key);

          const path = differenceAt(subscriber.value, value, 8);

          console.error(
            `reselect-kit: the selector ${name} read a part of the state its tracking missed, ` +
              'so it is read again on every change. Read the state only through the ' +
              'state argument, and memoize with the selectors of the kit.' +
              `\nIts value changed ${path === '' ? 'as a whole' : `at ${path}`} with no tracked part of the state changed.` +
              (origin === undefined ? '' : `\nThe hook was called at:\n${origin}`),
          );
        }
      }
    }
  }
}

const engines = new WeakMap<object, Engine>();

/** The engine of a store, created on first use. */
export const engineOf = (store: Store): Engine => {
  let engine = engines.get(store);

  if (engine === undefined) {
    engine = new Engine(store);
    engines.set(store, engine);
  }

  return engine;
};

export const newSubscriber = (
  compute: Subscriber['compute'],
  name: Subscriber['name'],
  origin?: string,
): Subscriber => ({
  compute,
  name,
  origin,
  value: undefined,
  state: NONE,
  dirty: false,
  stale: true,
  woken: 0,
  untrackable: false,
  computedAt: 0,
  tracked: eager,
  queued: false,
  listener: null,
  deps: null,
  nodes: [],
  index: -1,
});
