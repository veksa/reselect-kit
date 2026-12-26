/**
 * Records which parts of the state a selector reads.
 *
 * A tracked read hands the selector a proxy of the state. Every property it
 * reads through the proxy is recorded as a path from the root, and every
 * plain object or array it reads is handed out as a proxy too, so reads below
 * it are recorded as well. What the selector returns is unwrapped before it
 * goes anywhere else, so no proxy outlives the read.
 *
 * The state is immutable: a part that kept its reference kept its contents.
 * So a selector whose recorded paths all hold the same references in the next
 * state returns the same result for it, and the hooks need not run it.
 *
 * Memoized selectors of the core take part: they run on the raw state, so
 * their memoization works as usual, record the paths of each cache entry, and
 * pass them on when a later read hits the entry instead of reading the state.
 */

/** A recorded read: the path from the root, one property key per level. */
export type Path = readonly PropertyKey[];

/**
 * The parts of the state a read depends on: its own paths, and the
 * dependencies of the memoized selectors it read, shared rather than copied.
 */
export interface Deps {
  readonly paths: readonly Path[];
  readonly imports: readonly Deps[];
  /**
   * The read went past the tracking: it read a state the proxy did not hand
   * out. Whoever depends on it depends on the whole state.
   */
  readonly unknown: boolean;
}

/** A node of what one frame has read, one level of the state per node. */
interface Record {
  /** The value was used as a whole: returned, iterated, or its keys read. */
  whole: boolean;
  children: Map<PropertyKey, Record> | null;
}

/** The reads of one selector call in progress. */
export interface Frame {
  readonly root: Record;
  imports: Deps[] | null;
  unknown: boolean;
}

/** A proxy's part of the state, and where it is. */
interface Meta {
  readonly raw: object;
  readonly parent: Meta | null;
  readonly key: PropertyKey;
  /** The proxy's target: an empty object or array carrying this meta. */
  readonly target: object;
  /** The proxy; for the root, a new one is made per read instead. */
  proxy: object | null;
  /** The children read so far, so a child is proxied once per state. */
  children: Map<PropertyKey, Meta> | null;
  /** The frame this proxy last recorded into, and its record there. */
  frame: Frame | null;
  record: Record | null;
}

/** The frame reads are recorded into; `null` when nothing is tracked. */
let activeFrame: Frame | null = null;

export const currentFrame = (): Frame | null => activeFrame;

/**
 * Records the reads from here on into the frame, or none of them for `null`,
 * and returns the frame they went to before: whoever switches must switch back
 * to it in a `finally`, as the selector it runs may throw.
 */
export const switchFrame = (frame: Frame | null): Frame | null => {
  const previous = activeFrame;

  activeFrame = frame;

  return previous;
};

/**
 * Where a proxy's meta is kept: on its target, which is what the traps are
 * given, and read through the proxy by the same key. No map to look it up in,
 * and nothing for the garbage collector to trace but the objects themselves.
 */
const META: unique symbol = Symbol('reselect-kit tracking');

type Target = { [META]: Meta };

/** The meta of a proxy handed out by a tracked read, `undefined` for anything else. */
const metaOf = (value: unknown): Meta | undefined =>
  typeof value === 'object' && value !== null
    ? ((value as Partial<Target>)[META] as Meta | undefined)
    : undefined;

/**
 * The root meta of the state last read tracked, so its parts are proxied once
 * for all the reads of one task, such as a render. Released when the task
 * ends: kept, it would hold a copy of every part of the state read.
 */
let rootState: object | null = null;
let rootMeta: Meta | null = null;
let releasing = false;

const release = () => {
  rootState = null;
  rootMeta = null;
  releasing = false;
};

/**
 * Large containers already checked and found to hold no proxy. Small ones are
 * cheaper to check again than to remember.
 */
const clean = new WeakSet<object>();

const CLEAN_MIN_SIZE = 32;

const newRecord = (): Record => ({ whole: false, children: null });

export const newFrame = (): Frame => ({ root: newRecord(), imports: null, unknown: false });

const isTrackable = (value: unknown): value is object => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  if (Array.isArray(value)) {
    return true;
  }

  const proto = Object.getPrototypeOf(value);

  return proto === Object.prototype || proto === null;
};

const recordOf = (meta: Meta, frame: Frame): Record => {
  if (meta.frame === frame) {
    return meta.record as Record;
  }

  let record: Record;

  if (meta.parent === null) {
    record = frame.root;
  } else {
    const parent = recordOf(meta.parent, frame);
    const children = parent.children ?? (parent.children = new Map());
    let child = children.get(meta.key);

    if (child === undefined) {
      child = newRecord();
      children.set(meta.key, child);
    }

    record = child;
  }

  meta.frame = frame;
  meta.record = record;

  return record;
};

/** Records a read of a child; returns whether the parent is used whole. */
const recordChild = (meta: Meta, key: PropertyKey): boolean => {
  const frame = activeFrame;

  if (frame === null) {
    return false;
  }

  const parent = recordOf(meta, frame);

  if (parent.whole) {
    return true;
  }

  const children = parent.children ?? (parent.children = new Map());

  if (!children.has(key)) {
    children.set(key, newRecord());
  }

  return false;
};

const recordWhole = (meta: Meta, frame: Frame | null = activeFrame) => {
  if (frame !== null) {
    recordOf(meta, frame).whole = true;
  }
};

const childProxy = (meta: Meta, key: PropertyKey, value: object): object => {
  const children = meta.children ?? (meta.children = new Map());
  let child = children.get(key);

  if (child === undefined || child.raw !== value) {
    child = newMeta(value, meta, key);
    child.proxy = new Proxy(child.target, handler);
    children.set(key, child);
  }

  return child.proxy as object;
};

/**
 * Whether a key read on `raw` names something of the state rather than a
 * method its prototype supplies, such as an array's `map`.
 */
const isStateKey = (raw: object, key: PropertyKey) =>
  Object.prototype.hasOwnProperty.call(raw, key) || !(key in raw);

/**
 * The traps work on the part of the state the proxy stands for, not on the
 * proxy's target. The target is an empty object or array, never frozen, so a
 * frozen state — as Redux Toolkit leaves it in development — does not bind
 * what the traps may return.
 */
const handler: ProxyHandler<object> = {
  get(target, key) {
    const meta = (target as Target)[META];

    if (key === META) {
      return meta;
    }

    const value: unknown = Reflect.get(meta.raw, key);

    if (!isStateKey(meta.raw, key)) {
      // Iterating an array reads every element: the array is used whole.
      if (key === Symbol.iterator) {
        recordWhole(meta);
      }

      return value;
    }

    // Below a part used whole every read is covered: nothing to record, and no
    // proxy to make.
    if (recordChild(meta, key)) {
      return value;
    }

    return isTrackable(value) ? childProxy(meta, key, value) : value;
  },
  has(target, key) {
    const meta = (target as Target)[META];

    recordWhole(meta);

    return Reflect.has(meta.raw, key);
  },
  ownKeys(target) {
    const meta = (target as Target)[META];

    recordWhole(meta);

    return Reflect.ownKeys(meta.raw);
  },
  getOwnPropertyDescriptor(target, key) {
    const meta = (target as Target)[META];
    const descriptor = Reflect.getOwnPropertyDescriptor(meta.raw, key);

    recordWhole(meta);

    if (descriptor === undefined) {
      return undefined;
    }

    if ('value' in descriptor && isTrackable(descriptor.value)) {
      descriptor.value = childProxy(meta, key, descriptor.value);
    }

    // An array's `length` is the one property the target has as well, and it
    // must be reported as the target has it.
    if (!(Array.isArray(target) && key === 'length')) {
      descriptor.configurable = true;
    }

    return descriptor;
  },
  getPrototypeOf(target) {
    return Reflect.getPrototypeOf((target as Target)[META].raw);
  },
  set(target, key, value) {
    return Reflect.set((target as Target)[META].raw, key, value);
  },
  defineProperty(target, key, descriptor) {
    return Reflect.defineProperty((target as Target)[META].raw, key, descriptor);
  },
  deleteProperty(target, key) {
    return Reflect.deleteProperty((target as Target)[META].raw, key);
  },
};

const newMeta = (raw: object, parent: Meta | null, key: PropertyKey): Meta => {
  const target = (Array.isArray(raw) ? [] : Object.create(null)) as Target;
  const meta: Meta = {
    raw,
    parent,
    key,
    target,
    proxy: null,
    children: null,
    frame: null,
    record: null,
  };

  target[META] = meta;

  return meta;
};

/**
 * A new proxy of the whole state, for one tracked read. It is never reused —
 * a memoizer outside the kit that is keyed on the state sees a new argument
 * and reads the state again, so its reads are recorded too — but the proxies
 * of its parts are shared by every read of the same state.
 */
export const proxyState = (state: unknown): unknown => {
  if (!isTrackable(state)) {
    return state;
  }

  if (state !== rootState) {
    rootState = state;
    rootMeta = newMeta(state, null, '');

    if (!releasing) {
      releasing = true;
      queueMicrotask(release);
    }
  }

  return new Proxy((rootMeta as Meta).target, handler);
};

/** What the state argument of a call made during a tracked read is. */
export const enum StateKind {
  /** The proxy of the whole state: the call is tracked. */
  Root,
  /** A proxy of a part of it: the call depends on that part as a whole. */
  Part,
  /** Anything else: the call read a state the tracking did not hand out. */
  Foreign,
}

export const stateKind = (state: unknown): StateKind => {
  const meta = metaOf(state);

  if (meta === undefined) {
    return StateKind.Foreign;
  }

  return meta.parent === null ? StateKind.Root : StateKind.Part;
};

/** Whether a value is a proxy handed out by a tracked read. */
export const isProxy = (value: unknown): boolean => metaOf(value) !== undefined;

/** The path from the root of the part of the state a proxy stands for. */
export const pathOf = (proxy: unknown): PropertyKey[] => {
  const path: PropertyKey[] = [];

  for (let meta = metaOf(proxy); meta !== undefined && meta.parent !== null; meta = meta.parent) {
    path.unshift(meta.key);
  }

  return path;
};

/**
 * Records the paths into the frame as read whole at their ends: the reads of
 * an earlier run, such as a combiner's, that this run skipped.
 */
export const recordPaths = (frame: Frame, paths: readonly Path[]): void => {
  for (let p = 0; p < paths.length; p++) {
    const path = paths[p];
    let record = frame.root;

    for (let i = 0; i < path.length && !record.whole; i++) {
      const children = record.children ?? (record.children = new Map());
      let child = children.get(path[i]);

      if (child === undefined) {
        child = newRecord();
        children.set(path[i], child);
      }

      record = child;
    }

    record.whole = true;
  }
};

/** The part of the state a proxy stands for; anything else as it is. */
export const rawOf = (value: unknown): unknown => {
  const meta = metaOf(value);

  return meta === undefined ? value : meta.raw;
};

/** Records that the part of the state a proxy stands for is used as a whole. */
export const recordProxyWhole = (proxy: unknown, frame: Frame | null): void => {
  const meta = metaOf(proxy);

  if (meta !== undefined) {
    recordWhole(meta, frame);
  }
};

/**
 * Replaces the proxies in a value a selector returned with the parts of the
 * state they stand for, and records those parts as used as a whole: whoever
 * gets the value may read anything in them. Proxies inside arrays and plain
 * objects the selector built are replaced in place, or in a copy when the
 * container is frozen.
 */
export const unwrap = (value: unknown, frame: Frame | null): unknown =>
  typeof value === 'object' && value !== null ? unwrapItem(value, frame, 0) : value;

/** Results nested deeper than this are taken as they are: a cycle, or no proxy. */
const MAX_DEPTH = 64;

const unwrapItem = (item: object, frame: Frame | null, depth: number): unknown => {
  const meta = (item as Partial<Target>)[META];

  if (meta !== undefined) {
    recordWhole(meta, frame);

    return meta.raw;
  }

  return depth < MAX_DEPTH && isTrackable(item) && !clean.has(item)
    ? unwrapContainer(item, frame, depth + 1)
    : item;
};

type Writable = { [key: PropertyKey]: unknown };

/** The container itself, or a copy to write into when it is frozen. */
const writable = (container: object): Writable =>
  (Object.isFrozen(container)
    ? Array.isArray(container)
      ? container.slice()
      : Object.assign(Object.create(Object.getPrototypeOf(container)), container)
    : container) as Writable;

const unwrapContainer = (container: object, frame: Frame | null, depth: number): object => {
  let result: Writable | null = null;
  let size = 0;

  if (Array.isArray(container)) {
    size = container.length;

    for (let i = 0; i < size; i++) {
      const item: unknown = container[i];

      if (typeof item === 'object' && item !== null) {
        const next = unwrapItem(item, frame, depth);

        if (next !== item) {
          (result ?? (result = writable(container)))[i] = next;
        }
      }
    }
  } else {
    const source = container as Writable;

    for (const key in source) {
      size++;

      const item = source[key];

      if (
        typeof item === 'object' &&
        item !== null &&
        Object.prototype.hasOwnProperty.call(source, key)
      ) {
        const next = unwrapItem(item, frame, depth);

        if (next !== item) {
          (result ?? (result = writable(container)))[key] = next;
        }
      }
    }
  }

  if (result === null) {
    if (size >= CLEAN_MIN_SIZE) {
      clean.add(container);
    }

    return container;
  }

  return result;
};

const NO_PATHS: Path[] = [];
const NO_IMPORTS: Deps[] = [];

/** What the frame recorded, as dependencies to keep or pass on. */
export const finish = (frame: Frame): Deps => {
  const paths: Path[] = [];

  const collect = (record: Record, path: PropertyKey[]) => {
    if (record.whole || record.children === null) {
      paths.push(path.slice());
      return;
    }

    record.children.forEach((child, key) => {
      path.push(key);
      collect(child, path);
      path.pop();
    });
  };

  const { root } = frame;

  // A root nothing was read from has no path: the read depends on no state.
  if (root.whole || root.children !== null) {
    collect(root, []);
  }

  return {
    paths: paths.length === 0 ? NO_PATHS : paths,
    imports: frame.imports ?? NO_IMPORTS,
    unknown: frame.unknown,
  };
};

/** Adds dependencies a memoized selector kept to the frame. */
export const importDeps = (frame: Frame, deps: Deps): void => {
  if (deps.unknown) {
    frame.unknown = true;
  }

  if (deps.paths.length > 0 || deps.imports.length > 0) {
    (frame.imports ?? (frame.imports = [])).push(deps);
  }
};

/** Calls each path of the dependencies once, imports shared between them included. */
export const forEachPath = (deps: Deps, fn: (path: Path) => void): void => {
  // Most dependencies import none: nothing to tell apart.
  if (deps.imports.length === 0) {
    deps.paths.forEach(fn);
    return;
  }

  const seen = new Set<Deps>();

  const visit = (current: Deps) => {
    if (seen.has(current)) {
      return;
    }

    seen.add(current);
    current.paths.forEach(fn);
    current.imports.forEach(visit);
  };

  visit(deps);
};
