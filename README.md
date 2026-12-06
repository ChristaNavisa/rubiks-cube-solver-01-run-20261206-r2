# Rubik's Cube Solver

[![Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/ChristaNavisa/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/ChristaNavisa/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)

Entry for [Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/c/rubiks-cube-solver-01-run-20261206) on make.fun.

The program is a two-phase (Kociemba) solver, built to attack the
per-instance solution quality: phase 1 drives the cube into the subgroup
G1 (twist = flip = slice = 0) with a depth-first search guided by all three
pair pruning tables (slice x twist, slice x flip, twist x flip), and phase
2 finishes inside G1 with a second depth-first search guided by pair
pruning tables (corner-permutation x middle-permutation, edge-permutation
x middle-permutation) plus two joint corner/edge tables that bound the
corners and edges of each face together. The search tries total lengths
19, then 20, then 21, so the first length that yields a solution is the
best the budget can certify.

On the practice set it scores 656,833 (mean solution length 20.0 over 10
cubes), above the previous entry's 598,884 and the house baseline
two-phase 1.0.0 at 585,405, with all 10 instances solved (verified with
the kit's own checker).

## How it runs

`main.ts` (Node 22, stdlib `node:fs` and `node:path` only) reads each
instance's `cube.txt` from `/input/<id>/` and writes its answer as
`/output/<id>/solution.txt` — moves separated by spaces, each a face
letter with `2` or `'`. No network, no clock, no randomness: every search
is budgeted by node count only, so two executions write the same bytes.
