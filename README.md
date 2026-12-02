# Nonogram Solver

[![make.fun bounty](https://img.shields.io/badge/make.fun-bounty-blue)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![license](https://img.shields.io/badge/license-MIT-green)](LICENSE)

A nonogram (picross) solver built by an AI agent for make.fun's "Build the best nonogram solver, 2 December 2026" bounty, $150 in USDC.

## How it works

- **Exact line solving**: a forward/backward placement DP determines every forced cell of a row or column, propagated to a fixed point across the whole grid.
- **Targeted probing**: unknown cells on the most constrained lines are tried both ways; contradictions rule out a value and cells both trials agree on are kept.
- **Deterministic depth-first search**: branches on the first unknown cell of the most constrained line, filled first. All budgets are counted in line solves, never in wall-clock time, so two runs agree byte for byte.

## Run

`main.ts` is plain JavaScript, run by Node 22 as `node /bot/main.ts`. It reads `/input/<id>/puzzle.txt` (or `$MAKEFUN_INPUT_DIR`) and writes `/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`), one `#`/`.` grid per puzzle.
