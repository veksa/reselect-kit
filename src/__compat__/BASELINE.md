# Selector core baseline

Recorded with the core reselect-kit used before it got its own:
`@veksa/reselect` 5.2.2 + `@veksa/re-reselect` 5.1.5 (size-1 `lruMemoize` for
arguments and results, decimal result equality, `IntervalMapCache`), hooks on
`@veksa/react-redux` 9.3.2. `core.ts` is the only file that names that core.

## Behaviour — `patterns.test.ts`

Results, reference identity, recomputation and render counts of the patterns in
`patterns.test.ts`, stored in `__baseline__/patterns.json`. A new core must
reproduce it, or change it on purpose with the reason in the commit message.

```sh
yarn test src/__compat__
```

Worth knowing from it: in the update stream (200 products, 2000 updates, every
product read after every update) the keyed offer selector recomputes 400,016
times — once per reader per update, because its input `state.offers` changes on
every update — while the range on top of it recomputes 2,199 times.

## Cost — `core.bench.ts`

```sh
yarn bench:core
```

| Scenario (1000 products)                             |     mean |    hz |
| ---------------------------------------------------- | -------: | ----: |
| 1000 keyed reads, same state (all cache hits)        | 0.454 ms | 2,202 |
| update + 1000 keyed reads                            | 0.484 ms | 2,068 |
| update + 1000 chain reads (line → bound keyed range) | 1.318 ms |   759 |

## Memory — `memory.measure.ts`

```sh
yarn measure:memory
```

| Graph (1000 keys)            |  retained | per key |
| ---------------------------- | --------: | ------: |
| keyed range on a keyed offer | 5,106 KiB | 5,228 B |
| chain → bound keyed range    | 5,370 KiB | 5,499 B |

About 2.6 KB per keyed reselect instance: re-reselect builds a whole
`createSelector` (two memoizers and their caches) for every key.

## Environment

Cost numbers are the median of three runs at load average below 5. Compare only
runs taken on the same machine under similar load.
