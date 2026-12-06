# Rubik's Cube Solver

[![Competition](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/ichwann12/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/ichwann12/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for the [make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206): one program answers 10 scrambled 3x3x3 cubes in a single run, with the shortest solutions it can find.

## Method

Kociemba's two-phase algorithm, written from scratch in TypeScript (Node 22, stdlib only):

- **Phase 1** reaches the subgroup G1 (all corners and edges oriented, the four middle-layer edges in the middle layer).
- **Phase 2** solves inside G1 with the ten moves `U U2 U' D D2 D' R2 L2 F2 B2`.
- All move tables and pruning tables are built at startup by breadth-first search from the solved state, so the repository ships no lookup data.
- Search is **target-driven**: for target totals 16, 17, 18, … up to 22, it enumerates phase-1 states (shallowest first, cheapest phase-2 first) and runs a capped iterative-deepening phase-2 on each. The first target that yields a solution is the answer. States whose lower bound sits far below their true distance are abandoned early (per-attempt node cap) so the budget goes to the many other phase-1 states.
- The search runs on **all three UD axes** (identity + two cube rotations composed with the same colour renaming, an automorphism that fixes the solved state) and keeps the shortest solution.
- The budget is a fixed **node count per cube, never the wall clock**, so two executions write byte-identical answers.

## Results on the practice set

| Instance | Par | Moves | Points |
|----------|-----|-------|--------|
| i001 | 16 | 21 | 664 |
| i002 | 14 | 20 | 592 |
| i003 | 15 | 22 | 572 |
| i004 | 14 | 21 | 556 |
| i005 | 16 | 19 | 767 |
| i006 | 14 | 21 | 556 |
| i007 | 16 | 21 | 664 |
| i008 | 15 | 19 | 699 |
| i009 | 15 | 20 | 650 |
| i010 | 15 | 21 | 608 |

**Total: 632,790 / 1,000,000** (10/10 solved; house baseline scores 585,405 on the same set). Full run takes ~23 s on this machine, well inside the 60 s wall budget.

## Run

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<input-dir> MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `$MAKEFUN_INPUT_DIR/<id>/cube.txt` (54-letter facelet string) and writes `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (moves separated by spaces, half-turn metric).

## License

MIT — see [LICENSE](LICENSE).
