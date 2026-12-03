# reselect-kit 1.1.4 against this checkout

A large store and a selector graph over it, run on three selector stacks:

- `v1-weakmap`: reselect-kit 1.1.4 on reselect 5 and re-reselect with their defaults (`weakMapMemoize`,
  `FlatObjectCache`);
- `v1-lru`: reselect-kit 1.1.4 configured with `lruMemoize` and `IntervalMapCache`;
- `v2`: reselect-kit built from this checkout.

The store holds products, an offer per product, four lines per product and a 100 000-entry slice that no selector
reads. Every update replaces one offer immutably. The graph has keyed selectors per product, a chain selector per
line bound to its product, and two aggregates over the whole store. `graph.mjs` builds all of it the same way for
every stack.

The stand is not part of the npm package.

## Run

Node 24 and Google Chrome (set `CHROME` to its binary if it is not in the default macOS location).

```sh
cd benchmarks/compare
npm run setup     # builds and packs this checkout, installs the stand, bundles the pages
npm run node      # node compare.mjs [reps]: selector passes without React, then React in jsdom
npm run web       # node web/run.mjs [reps] [rows...]: React in headless Chrome
```

Each run waits until the load average is below 8 (`LOAD_MAX` for the browser run), starts a fresh process or browser
and interleaves the stacks. The summaries are medians over the repetitions; every run is kept in `results.json` and
`web/results.json`. After changing the kit, run `npm run setup` again.

## What is measured

**Node, `compare.mjs`.** `core`: one pass reads what a screen with every row would read: each product view, each
line and the two aggregates. A cold pass on a fresh graph, a warm pass on the same state, then a pass after each
update. `react`: the rows mounted in jsdom, then updates timed until no subscriber reads the store and React commits
nothing for two turns of the event loop.

**Browser, `web/run.mjs`.** The same rows in headless Chrome, with a trace for garbage collection and main-thread
tasks:

- mount until settled, the part of it spent inside selectors, GC during it, heap retained after it;
- the first 20 updates after mount, while v2 may still be tracking subscribers in idle time;
- how long that idle-time tracking goes on, by the wall clock in 300 ms steps;
- 100 updates after that: time until settled, the part inside selectors, main-thread busy time, the longest task;
- what is on screen at the end against the selectors read on the final state (`mismatches`, expected 0).

Results from one machine: [RESULTS.md](RESULTS.md).
