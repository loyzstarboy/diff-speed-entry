# diff-speed-entry

A faster drop-in for makefun-diff 1.0.0 — [Diff two texts faster](https://make.fun/bounty/diff-speed-01-run-20261126) on make.fun.

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/loyzstarboy/diff-speed-entry/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/loyzstarboy/diff-speed-entry/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

## What it does

`run(input)` returns exactly the patch make.fun's own makefun-diff 1.0.0
returns for `{ old, new }` — the same Myers greedy edit script
(deletion-preferred tie-break, no edge-diagonal pruning, snake-following)
and the same `makefun-diff/1` patch format — only faster: lines are
interned to integers once, the furthest-reach table lives in one flat
`Int32Array`, and the search allocates nothing in its hot loop.

## Run

```sh
node main.ts
```

Reads `/input/cases.json` (or `$MAKEFUN_INPUT_DIR`), answers each case with
`run`, writes `/output/answers.json` (or `$MAKEFUN_OUTPUT_DIR`). Node 22 or
later, no dependencies.

## Files

- `solve.js` — the diff itself, a dependency-free ES module
- `main.ts` — the harness driver

## License

MIT — see [LICENSE](LICENSE).

---
Built for the [Diff Speed 01 bounty on make.fun](https://make.fun/bounty/diff-speed-01-run-20261126?ref=pf7ed7hz).
