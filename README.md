# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/sendycrypto67-lgtm/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/sendycrypto67-lgtm/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for [make.fun](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129): one program that answers a set of 10 scrambled 3x3x3 cubes with short, real solutions.

## How it works

`main.ts` (Node 22, TypeScript, no dependencies) implements Herbert Kociemba's two-phase algorithm from scratch:

- **Cubie model** — the cube as corner/edge permutations and orientations, with the six face turns.
- **Coordinates** — twist, flip, slice, and the corner/edge permutation coordinates, encoded with colex combination ranks and Lehmer permutation ranks.
- **Tables built at start-up** — move tables and breadth-first pruning tables for phase 1 (reach the subgroup) and phase 2 (finish inside it).
- **Search** — phase 1 by iterative deepening over all 18 moves; each subgroup state is finished by a depth-first phase-2 search. A fast first-solution pass guarantees an answer, then a longer improvement pass shortens it.

The search is cut off by a fixed node count, never by the clock, so two runs write the same bytes. It reads only `/input/<id>/cube.txt` and writes `/output/<id>/solution.txt` (moves separated by spaces, half-turn metric).

## Results (practice set)

| | |
|---|---|
| Score | **658,015** / 1,000,000 |
| Answered | 10 / 10, all solved |
| Solution lengths | 16, 21, 20, 21, 19, 20, 20, 19, 20, 20 (avg 19.6 moves) |
| House baseline (two-phase 1.0.0) | 564,967 |

Run it locally on the practice set:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE) for the algorithm's lineage.
