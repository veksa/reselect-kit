# Results

reselect-kit 1.1.4 against 2.0.0 (`v2`), from one machine on 2026-12-03, three repetitions each. Ratios are
`v2 / v1-weakmap`: below 1 is better for 2.0.0.

Two rows need reading with care:

- **Browser, "until idle-time tracking is done".** 2.0.0 works out which part of the state each subscriber reads,
  in idle time after mount. With 20 000 subscribers that goes on for one 300 ms step after the first updates. It
  runs in idle callbacks, so it does not block the main thread; the ratio in that row compares a step with nothing.
- **Node, "mount until settled" in the React case.** jsdom has no `requestIdleCallback`, so 2.0.0 tracks right after
  mount with `setTimeout`, and those store reads fall inside the mount window. In Chrome the same mount is 14–16%
  faster than on 1.1.4.

## Browser (`npm run web`)

### 2000 product rows + 2000 line rows (4002 subscribers)

| metric                                                    | v1-weakmap | v1-lru |   v2 | v1-lru vs v1-weakmap | v2 vs v1-weakmap |
| --------------------------------------------------------- | ---------: | -----: | ---: | -------------------: | ---------------: |
| page start to app code, ms                                |       23.1 |   23.4 | 22.3 |                1.01× |            0.97× |
| mount to first frame, main-thread busy, ms                |       57.2 |   55.3 | 62.2 |                0.97× |            1.09× |
| mount until settled (wall), ms                            |       45.2 |   42.6 | 38.7 |                0.94× |            0.86× |
| of it inside selectors, ms                                |       7.96 |   6.69 | 4.82 |                0.84× |            0.60× |
| GC during mount, ms                                       |       4.15 |   3.49 | 2.82 |                0.84× |            0.68× |
| mount to next frame, ms                                   |       49.2 |   48.7 | 50.2 |                0.99× |            1.02× |
| heap retained after mount, MB                             |       19.4 |   17.5 | 11.5 |                0.91× |            0.59× |
| first 20 updates after mount, median ms                   |       4.71 |   4.99 | 0.52 |                1.06× |            0.11× |
| until idle-time tracking is done (wall, 300 ms steps), ms |       2.84 |   2.89 | 2.88 |                1.02× |            1.02× |
| update until settled, median ms                           |       4.14 |   4.55 | 0.20 |                1.10× |            0.05× |
| of it inside selectors, median ms                         |       2.46 |   2.79 | 0.13 |                1.14× |            0.05× |
| update until settled, p95 ms                              |       6.67 |   5.36 | 0.57 |                0.80× |            0.09× |
| main-thread busy per update, ms                           |       4.93 |   5.18 | 0.54 |                1.05× |            0.11× |
| longest main-thread task during updates, ms               |       21.2 |   16.8 | 12.3 |                0.79× |            0.58× |
| heap retained after updates, MB                           |       21.4 |   18.2 | 14.6 |                0.85× |            0.68× |

### 10000 product rows + 10000 line rows (20002 subscribers)

| metric                                                    | v1-weakmap | v1-lru |   v2 | v1-lru vs v1-weakmap | v2 vs v1-weakmap |
| --------------------------------------------------------- | ---------: | -----: | ---: | -------------------: | ---------------: |
| page start to app code, ms                                |       23.5 |   22.3 | 23.5 |                0.95× |            1.00× |
| mount to first frame, main-thread busy, ms                |        204 |    214 |  197 |                1.05× |            0.96× |
| mount until settled (wall), ms                            |        155 |    159 |  130 |                1.03× |            0.84× |
| of it inside selectors, ms                                |       39.0 |   41.4 | 19.7 |                1.06× |            0.51× |
| GC during mount, ms                                       |       19.0 |   19.4 | 13.7 |                1.02× |            0.72× |
| mount to next frame, ms                                   |        157 |    168 |  144 |                1.07× |            0.92× |
| heap retained after mount, MB                             |       92.3 |   85.2 | 49.1 |                0.92× |            0.53× |
| first 20 updates after mount, median ms                   |       35.7 |   33.2 | 17.5 |                0.93× |            0.49× |
| until idle-time tracking is done (wall, 300 ms steps), ms |       3.12 |   2.68 |  304 |                0.86× |           97.50× |
| update until settled, median ms                           |       36.4 |   32.3 | 2.07 |                0.89× |            0.06× |
| of it inside selectors, median ms                         |       17.2 |   14.1 | 0.28 |                0.82× |            0.02× |
| update until settled, p95 ms                              |       46.9 |   41.7 | 3.42 |                0.89× |            0.07× |
| main-thread busy per update, ms                           |       39.4 |   33.4 | 4.48 |                0.85× |            0.11× |
| longest main-thread task during updates, ms               |       96.8 |   79.8 | 43.9 |                0.82× |            0.45× |
| heap retained after updates, MB                           |        108 |   87.3 | 60.8 |                0.81× |            0.56× |

## Node (`npm run node`)

### core, 5k products / 20k lines

| metric                            | v1-weakmap | v1-lru |   v2 | v2 vs v1-weakmap |
| --------------------------------- | ---------: | -----: | ---: | ---------------: |
| cold pass, ms                     |       69.5 |   66.3 | 31.6 |            0.45× |
| GC in cold pass, ms               |       18.1 |   10.8 | 3.77 |            0.21× |
| heap retained after cold pass, MB |       47.6 |   39.4 | 22.6 |            0.47× |
| warm pass (same state), ms        |       33.8 |   38.6 | 11.2 |            0.33× |
| pass after one update, median ms  |       35.6 |   39.4 | 11.0 |            0.31× |
| pass after one update, p95 ms     |       49.2 |   46.2 | 13.1 |            0.27× |
| GC over all updates, ms           |        989 |   1180 |  130 |            0.13× |
| heap retained after updates, MB   |       49.1 |   38.9 | 22.7 |            0.46× |
| peak RSS, MB                      |        466 |    428 |  320 |            0.69× |

### core, 20k products / 80k lines

| metric                            | v1-weakmap | v1-lru |   v2 | v2 vs v1-weakmap |
| --------------------------------- | ---------: | -----: | ---: | ---------------: |
| cold pass, ms                     |        246 |    276 |  112 |            0.45× |
| GC in cold pass, ms               |       45.2 |   45.5 | 19.8 |            0.44× |
| heap retained after cold pass, MB |        188 |    155 | 87.7 |            0.47× |
| warm pass (same state), ms        |        176 |    197 | 47.5 |            0.27× |
| pass after one update, median ms  |        191 |    182 | 51.1 |            0.27× |
| pass after one update, p95 ms     |        241 |    234 | 67.4 |            0.28× |
| GC over all updates, ms           |       1648 |   2023 |  522 |            0.32× |
| heap retained after updates, MB   |        195 |    155 | 87.9 |            0.45× |
| peak RSS, MB                      |       1164 |   1046 |  631 |            0.54× |

### react, 2k product rows + 2k line rows

| metric                          | v1-weakmap | v1-lru |   v2 | v2 vs v1-weakmap |
| ------------------------------- | ---------: | -----: | ---: | ---------------: |
| mount until settled, ms         |       62.2 |   62.9 | 83.7 |            1.35× |
| GC during mount, ms             |       12.8 |   13.3 | 12.1 |            0.94× |
| heap retained after mount, MB   |       54.6 |   51.6 | 41.2 |            0.76× |
| update until settled, median ms |       6.72 |   7.23 | 0.42 |            0.06× |
| update until settled, p95 ms    |       8.64 |   9.43 | 1.18 |            0.14× |
| heap retained after updates, MB |       58.0 |   52.9 | 43.4 |            0.75× |
| peak RSS, MB                    |        374 |    238 |  226 |            0.61× |
