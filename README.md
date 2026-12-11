# reselect-kit

[![npm version](https://img.shields.io/npm/v/reselect-kit.svg?style=flat-square)](https://www.npmjs.com/package/reselect-kit)
[![npm downloads](https://img.shields.io/npm/dm/reselect-kit.svg?style=flat-square)](https://www.npmjs.com/package/reselect-kit)
[![license](https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square)](LICENSE.md)

Memoized selectors for Redux, with the tools to compose them: keyed caches,
safe path access, chains, bound and adapted selectors, and props-aware hooks.
It has its own selector core and depends on nothing but `react` and
`react-redux`.

> **About this package**
>
> `reselect-kit` continues [sgrishchenko/reselect-utils](https://github.com/sgrishchenko/reselect-utils),
> keeping its full commit history. That project is no longer maintained, so the
> work moved here under a new name rather than staying on a fork of a dormant
> repository.

## Features

- **Own selector core** - `createSelector` with a keyed cache per argument set, and `createCachedSelector` for an explicit key
- **Chain Selector Pattern** - Build selector pipelines with fluent interfaces for complex data transformations
- **Powerful Path Selectors** - Safely traverse and select nested object properties with protection against null/undefined
- **Bound Selectors** - Create selectors with predefined parameters for reuse across components
- **Adapted Selectors** - Transform selector parameters to simplify composition and reuse
- **Enhanced Structured Selectors** - Better typed alternatives to createStructuredSelector with caching support
- **Batched Store Reads** - Read a whole group of selectors through a single store subscription with `useSelectors`
- **Dependency tracking** - `useSelector` and `useSelectors` record which parts of the state a selector reads, and a dispatch runs only the selectors whose parts changed
- **Key Selector Composition** - Compose key selectors into one cache key
- **Cache lifetime** - Drop cache entries nobody has read for a while, swept by one shared timer
- **TypeScript Support** - Full TypeScript type definitions with strict typing

## Installation

reselect-kit requires **TypeScript 5.4 or later** — the floor the type tests run
against on every commit, together with every minor up to 7.0.

### Using npm or yarn

```bash
# npm
npm install reselect-kit react-redux

# yarn
yarn add reselect-kit react-redux
```

`react` and `react-redux` (9.2 or later) are peer dependencies; nothing else is
installed.

### Upgrading from 1.x

2.0 replaces `@veksa/reselect`, `@veksa/re-reselect` and `@veksa/react-redux`
with the kit's own core and the official `react-redux`. Remove those packages
and import `createSelector` and `createCachedSelector` from `reselect-kit`.

- **Array form only.** Input selectors are passed as an array:
  `createSelector([a, b], combiner)`, `createCachedSelector([a, b], combiner)(keySelector)`.
- **Options.** `createSelector` takes `{ keySelector, resultEqualityCheck, cacheLifetime }`.
  `memoize`, `argsMemoize`, `memoizeOptions` and friends are gone: every cache
  entry keeps its last result, and `resultEqualityCheck` decides whether a new
  result replaces it. Without one, a new instance of a class with the same
  fields as the last result (a decimal number, a date) does not replace it, so
  the decimal equality configured for 1.x is no longer needed.
- **Cache objects are gone.** `TreeCache`, `IntervalMapCache`, `cacheObject` and
  `selectorCreator` are removed. Use `cacheLifetime` (milliseconds) to drop
  entries nobody reads, and start the sweeper once with `initGarbageCollector()`.
- **Chain options.** `ChainSelectorOptions.createSelectorOptions` returns
  `{ resultEqualityCheck, cacheLifetime }` instead of `{ selectorCreator, cacheObject }`.
- **Removed from selectors:** `getMatchingSelector`, `removeMatchingSelector`,
  `clearCache` and `cache`, and of the reselect selector API
  `resetRecomputations`, `memoizedResultFunc`, `lastResult`,
  `dependencyRecomputations`, `resetDependencyRecomputations`, `memoize` and
  `argsMemoize`. A selector keeps `resultFunc`, `dependencies`,
  `recomputations()` and, when it has one, `keySelector`.
- **Props are keyed by their contents.** A plain props object with at most 16
  enumerable keys is compared key by key, symbol-keyed and non-enumerable ones
  included, so a fresh `{ id }` on every call still reaches its entry. Other objects —
  larger plain ones, class instances — are compared by reference, as every
  argument was before: changing one in place goes unseen, so pass a new object
  instead. Bound selectors follow this themselves and copy such props rather
  than write the binding into them.
- **The key selector is required** by `createCachedSelector`: an options object
  with neither `keySelector` nor `keySelectorCreator` throws when it is created,
  not on the first read.
- **Hooks** read the store from the `react-redux` `<Provider>`, and run a
  selector only when a part of the state it read changed — see
  [Dependency tracking](#dependency-tracking). Read the state only through the
  selector's `state` argument.

### Upgrading from 1.0.x to 1.1

Props are no longer a type parameter of their own: a selector is typed by the
tuple of arguments it takes after `state`, and a parametric selector is simply
one whose tuple is not empty. Call sites that let the types be inferred are
unaffected. Ones that spell the type arguments out move the props into the tuple:

```typescript
// before
useSelector<State, PersonProps, Person>(getPerson, { personId: 1 });
createPathSelector<State, Person, PersonProps>(getPerson);
createChainSelector<State, PersonProps, Person>(getPerson);

// after
useSelector<State, Person, [PersonProps]>(getPerson, { personId: 1 });
createPathSelector<State, Person, [PersonProps]>(getPerson);
createChainSelector<State, Person, [PersonProps]>(getPerson);
```

`createCachedSequenceSelector` infers everything from the array it is given, so
its type arguments cannot be written out at all — annotate `state` in the
selectors instead.

Two more consequences of the same change:

- a sequence returns a tuple of the individual result types rather than `R[]`,
  which is what makes each position keep its own type;
- a chain step that reads props now makes them required for the whole built
  selector even when the base selector had none. That type used to be dropped,
  so this surfaces as a new error on code that was already passing the props.

## Examples

### Selectors

```typescript
import { createSelector, createCachedSelector } from 'reselect-kit';

const getUsers = (state: State) => state.users;
const getUserId = (state: State, props: { userId: string }) => props.userId;

// One cache entry per argument set: an inline `{ userId }` reaches the same
// entry on every call, so the result keeps its reference.
const getUser = createSelector([getUsers, getUserId], (users, userId) => users[userId]);

getUser(state, { userId: '123' });

// An explicit key: calls with the same key share one entry.
const getUserName = createCachedSelector(
  [getUsers, getUserId],
  (users, userId) => users[userId]?.name,
)((state, props) => props.userId);
```

### Safe nested access

```typescript
import { createPathSelector } from 'reselect-kit';

const getUser = createPathSelector((state) => state.user);
const getUserByUserId = createPathSelector((state, props) => state.users?.[props.userId]);

// Walking the path builds a selector; calling it reads the store
const address = getUser.address()(state); // undefined if the path is broken
const userAddress = getUserByUserId.address()(state, { userId: '123' });
```

### Basic Usage Patterns

#### Segment Selector

```typescript
import { createSegmentSelector } from 'reselect-kit';

interface IUserStore {
  address: string;
}

interface IUserSegment {
  user: IUserStore;
}

const defaultUser: IUserStore = { address: 'Default address' };

const getUserSegment = createSegmentSelector<IUserSegment, IUserStore>(
  (state) => state.user,
  defaultUser,
);
```

#### Path Selector

```typescript
import { createPathSelector } from 'reselect-kit';

const state = {
  user: {
    address: 'Some user address',
  },
};

const getUserAddress = createPathSelector((state) => state.user).address();
```

#### Prop Selector

```typescript
import { createPropSelector } from 'reselect-kit';

const getUserIdFromProps = createPropSelector<{ userId: number }>().userId();
```

#### Bound Selector

```typescript
import { createSelector, createBoundSelector } from 'reselect-kit';

const getUserByName = createSelector(
  [(state) => state.users, (state, props) => props.userName],
  (users, userName) => users[userName],
);

const getAdmin = createBoundSelector(getUserByName, { userName: 'admin' });

// Usage:
const admin = getAdmin(state); // Same as getUserByName(state, {userName: 'admin'})
```

#### Adapted Selector

```typescript
import { createSelector, createAdaptedSelector } from 'reselect-kit';

const getUserByNameAndRole = createSelector(
  [(state) => state.users, (state, props) => props.userName, (state, props) => props.userRole],
  (users, userName, userRole) => users[userName][userRole],
);

const getAdmin = createAdaptedSelector(getUserByNameAndRole, (props: { name: string }) => ({
  userName: props.name,
  userRole: 'admin',
}));

// Usage: the adapted selector takes the props the mapping accepts
const admin = getAdmin(state, { name: 'alice' });
// Same as getUserByNameAndRole(state, {userName: 'alice', userRole: 'admin'})
```

#### Chain Selectors

```typescript
import { createChainSelector } from 'reselect-kit';

// Create a base selector
const getUserData = (state) => state.users;

// Build a selector chain
const getActiveUserEmails = createChainSelector(getUserData)
  .map((users) => users.filter((user) => user.active))
  .map((activeUsers) => activeUsers.map((user) => user.email))
  .build();

// Usage:
const activeEmails = getActiveUserEmails(state); // ['alice@example.com', 'bob@example.com']
```

## Advanced Examples

### Using Structured Selectors

```typescript
import { createCachedStructuredSelector } from 'reselect-kit';

const getUserProfile = createCachedStructuredSelector({
  name: (state) => state.user.name,
  email: (state) => state.user.email,
  address: createPathSelector((state) => state.user).contact.address(),
})({
  keySelector: (state, props) => props.userId,
});

// Usage:
const profile = getUserProfile(state, { userId: '123' });
// Returns: { name: 'John', email: 'john@example.com', address: { ... } }
```

### Reading a Batch of Selectors in a Component

The same structural idea at the call site: `useSelectors` takes an object of
selectors and reads them all through one store subscription.

```typescript
import { useSelectors } from 'reselect-kit';

const OfferRow = ({ product }) => {
  const { low, high, quantity } = useSelectors({ low: getLow, high: getHigh, quantity: getQuantity }, { product });

  return <Row low={low} high={high} quantity={quantity} />;
};
```

Which of the two to use is a question of where the memoization should live, not
of speed — they perform the same:

|              | `createCachedStructuredSelector`              | `useSelectors`                   |
| ------------ | --------------------------------------------- | -------------------------------- |
| What it is   | a selector: composable, usable outside React  | a read at the call site only     |
| Memoization  | one module-level cache, keyed                 | one slot per component instance  |
| Cache key    | a key selector is required                    | none                             |
| Cache sizing | must hold every live row, or it thrashes      | dies with the component          |
| Sharing      | two components with the same key compute once | every component computes its own |

Reuse the batch elsewhere, or feed it into another selector — build a structured
selector. If the batch is simply "what this component reads", reach for the hook
and skip the key selector and the cache sizing.

### Key Selector Composition

```typescript
import { stringComposeKeySelectors } from 'reselect-kit';

// Compose several key selectors into a single one. `stringComposeKeySelectors`
// joins the composed keys with `:`.
const keySelector = stringComposeKeySelectors(
  (state, props) => props.userId,
  (state, props) => props.view,
);

// Usage:
// keySelector(state, { userId: '123', view: 'details' }) returns '123:details'
```

## API Reference

### Core Functions

#### createSelector

```typescript
createSelector(inputSelectors, combiner, options?);
```

Runs the input selectors with the selector's arguments and the combiner with
their results. The cache holds an entry per argument set: each argument after
`state` is one level of the key, and a plain-object argument (props) adds its
own keys and values, symbol-keyed and non-enumerable ones included, so an
inline `{ id }` reaches the same entry on every call. A plain object with more
than 16 enumerable keys is data rather than props, so it is keyed by reference. Other object
arguments are keyed by reference in a `WeakMap`, so they do not keep their
entries alive.

Each entry returns its result again when called with the same state, and
otherwise reruns the input selectors and recomputes only when one of their
results changed. Without a `keySelector`, the last input results and their
result are also shared by all entries: a selector whose inputs ignore the
props computes once for every caller, as a single memoized selector does.

Entries are kept for the lifetime of the selector unless `cacheLifetime` is
set, so give one to selectors read with many different props.

A recomputed result equal to the previous one by `resultEqualityCheck` is
dropped and the previous one returned, so selectors and components reading it
see no change. Without the option, two instances of one class with the same
own fields, symbol and non-enumerable ones included, compared a few levels
down, are equal: two equal numbers of a decimal library built apart (`Big`,
`Decimal`), two dates of the same time. Plain objects and arrays are compared
by reference, as are maps, sets, typed arrays and instances with no fields of
their own. Pass `resultEqualityCheck: Object.is` for a class that keeps part
of its state in private fields or closures beside its public fields.

| Option                | What it does                                                                                          |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| `keySelector`         | `(state, ...params) => key`: the key is the whole cache key, and calls with equal keys share an entry |
| `resultEqualityCheck` | `(previous, next) => boolean`: when true, the previous result is returned and its reference kept      |
| `cacheLifetime`       | milliseconds: entries not read for that long are dropped by the sweeper                               |

The selector exposes `resultFunc`, `dependencies`, `recomputations()` and, when
given one, `keySelector`.

#### createCachedSelector

```typescript
createCachedSelector(inputSelectors, combiner)(keySelector);
createCachedSelector(inputSelectors, combiner)({ keySelector, resultEqualityCheck, cacheLifetime });
createCachedSelector(inputSelectors, combiner)({ keySelectorCreator });
```

`createSelector` with a required key selector, given in a second call. The key
selector may declare params the input selectors do not read, such as an extra
cache dimension; the finished selector takes both.

#### initGarbageCollector

```typescript
initGarbageCollector();
```

Starts the one timer that sweeps every selector created with `cacheLifetime`,
every 10 seconds. An entry is dropped its lifetime, rounded up to whole 10
seconds, after its last read, or up to 10 seconds later: with 10000 that is
10 to 20 seconds. Reading it refreshes it. Without the collector nothing
expires. Calling it more than once does nothing, and the timer never keeps a
Node process alive.

#### createChainSelector

Creates a selector that can be chained with map and chain methods.

```typescript
createChainSelector(baseSelector).map(transformFn).build();
```

##### ChainSelector Methods

###### chain

Transforms the output of the previous selector by creating a new selector based on its result. This is where the real power of chain selectors comes in, allowing composition of selectors where the output of one becomes the context for creating the next.

```typescript
chain<S2, R2, Params2>(
  fn: (result: R1) => (state: S2, ...params: Params2) => R2,
  options?: ChainSelectorOptions,
): ChainSelectorResult
```

- **fn** - Function that receives the previous selector's result and returns a new selector
- **options** - Optional configuration for caching and key selection

A step reading props adds them to what the built selector requires, whether or
not the base selector had any: the arguments of every level are merged rather
than the level having to match the base.

**Examples:**

```typescript
// Basic chaining - transform one selector's result into another selector
const userWithDetails = createChainSelector((state) => state.users)
  .chain((users) => (state) => {
    // This function receives the users result and returns a new selector
    const userIds = Object.keys(users);
    return userIds.map((id) => state.userDetails[id]);
  })
  .build();

// Parametric selectors with chain
const getUserPostsById = createChainSelector(propSelector)
  .chain((props) => {
    // Use the props to create a targeted selector
    return createSelector(
      [(state) => state.users[props.userId], (state) => state.posts],
      (user, posts) => posts.filter((post) => post.authorId === user.id),
    );
  })
  .build();

// Multiple chains
const getUserStats = createChainSelector((state) => state.users)
  .chain((users) => (state) => Object.values(users).filter((user) => user.active))
  .chain((activeUsers) => (state) => ({
    activeCount: activeUsers.length,
    totalCount: Object.keys(state.users).length,
    activeRatio: activeUsers.length / Object.keys(state.users).length,
  }))
  .build();
```

###### map

Transforms the output of the selector with a simple transformation function. Unlike `chain`, `map` doesn't create a new selector but just transforms the result of the current one.

```typescript
map<R2>(fn: (result: R1) => R2, options?: ChainSelectorOptions): SelectorMonad
```

###### Keyed levels

A level only gets a keyed cache when its key can actually vary. Where the key is
a constant, the cache would hold a single entry for the lifetime of the chain
while every call still paid for the key computation and the lookup guarding it,
so the level is built as a plain memoized selector instead — the same mapping
without the layer.

What each level knows about its key differs:

- a `map` level derives a plain `() => output`, never a cached selector, so its
  key is its base's own and is composed once at build time. A chain of `map`s
  over a plain (uncached) selector composes to the default key, and the built
  selector then carries no `keySelector`;
- a `chain` level cannot know its key at build time, because the selector it
  derives exists only per call and may itself be cached — chaining a bound
  cached selector off a plain base is the ordinary case. So it always carries a
  `keySelector` that resolves the derived selector's key. Over an uncached base
  that key evaluates to the default, but it is not the default _selector_, so a
  level built on top of it does take the keyed path and holds a single entry.

Chaining off a cached selector is where those caches earn their keep.

###### build

Completes the chain and returns the final selector function that can be used in components.

```typescript
build(): Selector<S, R, Params>
```

#### createPathSelector

Creates a selector that safely accesses nested properties. Property access walks
the path and the call terminates it, producing the selector.

```typescript
createPathSelector(sourceSelector).some.nested.path();
```

#### createBoundSelector

Creates a selector with predefined props. Whatever the binding does not supply
stays required; a binding covering every prop leaves a plain selector.

```typescript
createBoundSelector(selector, binding);
```

#### createAdaptedSelector

Adapts a selector to work with a different props shape. The adapted selector
takes the props the mapping accepts, in place of the ones the base selector reads.

```typescript
createAdaptedSelector(selector, propsAdapter);
```

#### createCachedStructuredSelector

Creates a structured selector with caching support. The second call takes either
options object or the key selector on its own.

```typescript
createCachedStructuredSelector(selectors)({ keySelector });
```

The key selector is typed from the batch, so its `state` and props are the ones
the batch reads.

The second call needs a way to derive the key: a `keySelector`, given on its own
or inside the options, or a `keySelectorCreator` that produces one. An options
object carrying neither throws when the selector is created.

#### createEmptySelector

Creates a selector that always returns `undefined` regardless of input. Useful as a placeholder or for conditional selection logic.

```typescript
const emptySelector = createEmptySelector(baseSelector);
// Always returns undefined; the result widens to `R | undefined` and the
// selector takes whatever arguments it is called with
```

#### createPropSelector

Creates a selector that returns the props passed to it, enabling strongly-typed access to props in selector chains.

```typescript
const propSelector = createPropSelector();
// Usage: propSelector(state, props) returns props

// In a chain
const userByIdSelector = createChainSelector(propSelector)
  .chain((props) => createPathSelector((state) => state.users[props.userId]).profile())
  .build();
```

#### createSegmentSelector

Creates a selector with a default/initial value when the selection returns null or undefined.

```typescript
const getUserSettings = createSegmentSelector(
  (state) => state.userSettings,
  { theme: 'light', notifications: true }, // Default value if userSettings is null/undefined
);
```

#### createSequenceSelector

Runs a group of selectors and collects their results positionally. The result is
a tuple of the individual result types, and `state` and the extra arguments are
merged across the group, so a single parametric member makes props required for
the whole sequence.

```typescript
const getUserStats = createSequenceSelector([
  (state) => state.user.postsCount,
  (state) => state.user.followersCount,
  (state) => state.user.likesCount,
]);

// getUserStats(state) returns [postsCount, followersCount, likesCount]
```

#### createCachedSequenceSelector

The cached counterpart of `createSequenceSelector`: the second call takes
the same options, with the key selector typed from the group.

```typescript
const getPostStats = createCachedSequenceSelector([
  (state, props) => state.posts[props.postId].likes,
  (state, props) => state.posts[props.postId].comments,
])({
  keySelector: (state, props) => props.postId,
});

// getPostStats(state, { postId: 1 }) returns [likes, comments]
```

### Hooks

#### useSelector

Reads one selector from the store. Props are compared shallowly, so an inline
object literal does not invalidate the selector on every render.

```typescript
const price = useSelector(getPrice, { product });
```

#### useSelectors

Reads a batch of selectors through a **single** store subscription and returns
their results as one object.

```typescript
const { product, low, high } = useSelectors(
  { product: getProduct, low: getLow, high: getHigh },
  { product },
);
```

The props argument follows the batch: it is rejected when no selector takes
props, required as soon as one requires them, and optional when every selector
that reads props declares them optional. The props of the batch are intersected,
so one object satisfies every member.

Every member is read as `selector(state, props)`, so a selector that requires a
third argument does not belong in a batch — the batch has nothing to pass for it
and it arrives as `undefined`.

Seven `useSelector` calls in a row component mean seven store listeners, seven
`useSyncExternalStore` instances and seven snapshot comparisons per dispatch;
`useSelectors` collapses them into one of each. The result object keeps its
reference while every field is unchanged, so an update that touches nothing the
row reads does not re-render it.

The trade-off against separate hooks is granularity: a change in a part of the
state any member read re-runs the whole batch, which for memoized selectors is
a cache hit per field. See [Reading a Batch of Selectors in a Component](#reading-a-batch-of-selectors-in-a-component)
for how this compares with a structured selector.

#### Dependency tracking

The hooks record which parts of the state each selector reads, and a dispatch
runs only the selectors whose parts changed, instead of every selector on the
screen. The state is immutable, so a part that kept its reference kept its
contents: after a dispatch the kit compares the old and the new state only
along the paths some hook read, and goes down a branch only where the
reference changed.

- **Reads are recorded through a proxy of the state** that the selector gets
  while it is tracked. What a selector returns is unwrapped before it leaves,
  so components and memoized results only ever see the state itself.
- **Memoized selectors take part.** A cache entry keeps the paths it was
  computed from and passes them on to a hook that hits it. A combiner gets the
  raw results of its inputs, so what it computes does not change; when an
  input returned a part of the state, the combiner runs once more on its proxy
  to learn what it reads of it — `items[id]`, not all of `items`. A combiner
  that iterates its input depends on it whole, and is not run twice again.
- **Mounting costs what it did without tracking.** A hook is first computed as
  without tracking and depends on the whole state; its reads are recorded
  afterwards, in slices of a few milliseconds while the main thread is idle.
- **A read the proxy cannot see** — the store read directly, or a memoizer
  outside the kit that returns a result without reading the state — is caught
  by a watchdog that re-reads a few selectors per dispatch on the raw state
  (four in development, one in production). A result with the same content
  counts as the same, such as an object rebuilt after its cache entry expired.
  A selector found reading past the tracking goes back to depending on the whole state, and in development the
  kit reports it in a console error once per hook call site: the selector's name, the path where its value
  changed (`.rows[2].title`) and the stack of the component's call, so an anonymous inline selector can be
  found too.

### Key Selectors

#### stringComposeKeySelectors

Composes several key selectors into one that joins their keys with `:`. The
result carries its inputs as `dependencies`, which is what lets
`createBoundSelector` drop the key selectors whose props it has bound.

```typescript
const keySelector = stringComposeKeySelectors(
  (state, props) => props.userId,
  (state, props) => props.view,
);

// keySelector(state, { userId: '123', view: 'details' }) returns '123:details'
```

#### arrayComposeKeySelectors

The same composition, producing an array key instead of a string. Nested array
keys are flattened. A cached selector compares an array key part by part, so
`['123', 'details']` reaches the same entry on every call.

```typescript
const keySelector = arrayComposeKeySelectors(
  (state, props) => props.userId,
  (state, props) => props.view,
);

// keySelector(state, { userId: '123', view: 'details' }) returns ['123', 'details']
```

#### createKeySelectorComposer

Builds a composer of your own from a function that reduces N key selectors into
one. Both composers above are built with it.

```typescript
const commaComposeKeySelectors = createKeySelectorComposer(
  (...keySelectors) =>
    (state, props) =>
      keySelectors.map((keySelector) => keySelector(state, props)).join(),
);
```

#### createKeySelectorCreator

Builds the `keySelectorCreator` that `createCachedSelector` calls to derive a selector's key
from its inputs: it collects the key selectors of every cached input, flattens
already-composed ones, drops duplicates and the default key, and composes what is
left with the given composer.

```typescript
const fullNameSelector = createCachedSelector(
  [personByMessageIdSelector],
  toFullName,
)({
  keySelectorCreator: createKeySelectorCreator(stringComposeKeySelectors),
});
```

A chain builds its own creator from the `keySelectorComposer` it was given, so
inside a chain the composer is what you configure, not the creator.

#### defaultKeySelector

The key of a selector that has nothing to key on — a single constant. Key
composition drops it, so a chain whose key cannot vary carries no cache at all.

#### ChainSelectorOptions

The options every chain level accepts, either on `createChainSelector` itself or
per `chain` / `map` call. A per-level object overrides what the chain was created
with, and the merged result carries to the levels after it.

```typescript
type ChainSelectorOptions = {
  // called per level
  createSelectorOptions?: () => { resultEqualityCheck?; cacheLifetime? };
  keySelectorComposer?: KeySelectorComposer;
};
```

### Debugging

#### setDebugMode / isDebugMode

Debug mode makes every creator tag the selectors it builds with a readable
`selectorName`, composed from the names of what they were built from. It is off
by default, since the names cost string work on every build.

```typescript
import { setDebugMode } from 'reselect-kit';

setDebugMode(process.env.NODE_ENV !== 'production');
```

## Performance

The core is measured against the reselect + re-reselect pair it replaces with
the benchmarks in `src/__compat__` (`yarn bench:core`, `yarn measure:memory`);
see [BASELINE.md](src/__compat__/BASELINE.md). Keyed reads run about 3–5× faster, and
a keyed entry takes a fraction of the memory, since there is no whole selector
per key.

[benchmarks/compare](benchmarks/compare) runs 1.1.4 and this checkout on a large
store, without React and with 20 000 subscribed rows in headless Chrome. There an
update settles about 17× sooner and the heap after mount is half the size; see
[RESULTS.md](benchmarks/compare/RESULTS.md).

## Contributing

This project welcomes contributions and suggestions. Feel free to submit a Pull Request.

## License

[MIT](LICENSE.md)
