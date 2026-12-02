# Exact Nonogram Solver

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Wanxt27/nonogram-solver-01-run-20261202-entry/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Wanxt27/nonogram-solver-01-run-20261202-entry/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

An exact nonogram solver for the [make.fun bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202) — build the best nonogram solver. Practice score: **400,000 / 1,000,000** (the four small practice instances solved exactly; the six larger ones are answered in the required format but not solved — random dense grids where line solving leaves ~95% of cells unknown and a single guess cascades to only a handful of cells).

## How it works

1. **Exact line solving** by a small automaton DP: a line's states are (blocks finished, cells of the current block filled). Forward and backward reachability over that graph tell, for each cell, which values occur on some complete placement of the line's blocks. A cell with only one possible value is forced; a cell with none means contradiction. The state graph depends only on the clue, so it is compiled once per distinct clue and cached.
2. **Incremental propagation**: rows and columns are re-solved only when a cell they touch changes, so a search node costs a handful of line solves instead of a whole sweep.
3. **Deterministic backtracking search**: most-constrained unknown cell first, filled before empty, with work budgets counted in line solves and search nodes — never in wall-clock time — so two runs write byte-identical output.

## Run

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` at the repository root reads each instance's `puzzle.txt` from `/input/<id>/` and writes `/output/<id>/solution.txt` (Node 22, standard library only).

## Referral

Earn money making things with AI on make.fun: https://make.fun/r/qzc860x6
