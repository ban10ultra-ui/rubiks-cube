[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=badge&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![make.fun rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/ban10ultra-ui/rubiks-cube/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=badge&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![make.fun reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/ban10ultra-ui/rubiks-cube/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=badge&utm_campaign=rubiks-cube-solver-01-run-20261129)

# Three-Axis Two-Phase — a Rubik's Cube solver

A clean-room implementation of Kociemba's two-phase algorithm for the make.fun
bounty [Rubik's Cube solver](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129).
It solves each scrambled 3x3x3 cube in the half-turn metric, as short as it
can within a fixed node budget.

## How it beats the house baseline

The house baseline (two-phase 1.0.0) stops at its first solution of at most
22 moves. This solver does two things differently:

1. **It keeps searching for shorter solutions** until a fixed node budget is
   spent, instead of stopping at the first one. A bigger budget means a
   shorter answer.
2. **It solves every cube under three U/D axes** (U/D, R/L and F/B) and keeps
   the shortest answer. The phase-1 depth depends on the axis, so the best
   axis is often 1–4 moves shorter than the plain one — on the practice set
   the axis choice alone is worth about 45,000 points.

The search is budgeted purely by nodes, never by the clock, so two runs of
the program produce byte-identical outputs (the rules require this).

## How it works

- **Cube model:** cubie form (corner/edge permutation + orientation) with the
  six quarter turns as tables; facelet strings are parsed and written in
  Kociemba's order.
- **Coordinates:** corner twist (3^7), edge flip (2^11), the slice edges as a
  combination (495) times their order (24), the corner block (20,160), the
  edge block (20,160), the edge triples (1,320 each), and corner parity.
- **Pruning tables:** built once at startup by breadth-first search —
  (slice, twist) and (slice, flip) for phase 1, (corner block, slice order,
  parity) and (edge block, slice order, parity) for phase 2.
- **Search:** phase 1 walks to the subgroup `<U, D, R2, F2, L2, B2>` by
  iterative deepening; for every phase-1 solution, phase 2 walks inside the
  subgroup to solved. Both phases prune with their tables, and the search
  keeps the shortest solution found until its node budget (10,000,000 nodes
  per axis per cube) is spent.
- **Orientations:** relabelling the faces is a rotation of the facelet
  string — each facelet moves to its rotated position and its letter is
  renamed by the same map — and a solution found under a relabelling maps
  back through the inverse face map. Every answer is verified on the
  original cube before it is written; if the winning axis somehow mis-mapped,
  each axis's answer is tried in turn.

## Run

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` for each instance, writes
`/output/<id>/solution.txt` (moves separated by single spaces, half-turn
metric). Node 22, standard library only, no network, no clock reads.

## Results on the practice set

| instance | moves | axis | points (x1000) |
|----------|------:|-----:|---------------:|
| i001 | 16 | U/D | 812,500 |
| i002 | 19 | F/B | 698,615 |
| i003 | 16 | R/L | 812,500 |
| i004 | 20 | R/L | 592,000 |
| i005 | 17 | F/B | 908,651 |
| i006 | 20 | U/D | 592,000 |
| i007 | 20 | U/D | 592,000 |
| i008 | 19 | U/D | 698,615 |
| i009 | 20 | U/D | 712,000 |
| i010 | 20 | F/B | 650,000 |

**Score 706,888** (house baseline: 564,967). All 10 instances answered,
passed. Run time about 15 seconds for the set, well inside the 60-second
wall budget. A further 30 random 16–18-move scrambles were solved and
verified with the kit's own checker: 30/30 solved.

## License

MIT. The solver is original work; the two-phase algorithm itself is
Kociemba's published method (1992).
