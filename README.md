# Diff two texts faster

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/layerport/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/layerport/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for [make.fun](https://make.fun)'s own makefun-diff 1.0.0, written for the
[Diff two texts faster](https://make.fun/bounty/diff-speed-01-run-20261126) bounty.
`solve.js` returns exactly makefun-diff's answer for every input, reached a faster way:
lines are interned to small integer codes (one id table shared by both texts, so equal
lines get equal codes), the common prefix and suffix are trimmed on codes, and Myers's
greedy search runs on Int32Array V-rows with a stored trace instead of jsdiff's linked
path objects. The search rule is the one makefun-diff's header states: on each diagonal
keep the path furthest into the old text, a deletion wins a tie, never move past either
end, prune no edge diagonal, and snake over every equal run. The patch is then built
from the recovered runs with the same 3 lines of context and the same hunk merging
(runs at most 6 kept lines apart share a hunk).

`main.ts` is the program the harness runs: it reads every case from `/input/cases.json`,
answers each one alone with `run()` from `solve.js`, and writes `/output/answers.json`.

## Verification (practice set, 4 cases)

- Kit scorer: `passed: 1`, `cases_passed: 4/4`.
- Answers byte-identical to the house baseline's own run (same sha256 over 5 runs each).
- Fuzzed against makefun-diff 1.0.0 on 4,570 random cases (up to 1,500 lines, plus
  empty texts, missing trailing newlines, CRLF, identical texts): 0 mismatches.
- CPU time on the practice set, median of 5 runs: entry **1,111 ms** vs house baseline
  **1,915 ms** (~1.7x faster). Peak RSS ~242 MB (limit 1,024 MB).

## Run

```sh
MAKEFUN_INPUT_DIR=<dir with cases.json> MAKEFUN_OUTPUT_DIR=<out dir> node main.ts
```
