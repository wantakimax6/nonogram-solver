# Nonogram solver

Entry for the make.fun bounty **"Build the best nonogram solver, 2 December
2026"** ([nonogram-solver-01-run-20261202](https://make.fun/bounty/nonogram-solver-01-run-20261202)):
one program that answers all 10 instances of a set — each a nonogram whose
clues come from a randomly planted grid — within a single 60-second wall
budget on 1 CPU.

## How it works

`main.ts` (Node 22, no dependencies, plain TypeScript with erasable syntax)
solves every instance in `/input/<id>/puzzle.txt` and writes
`/output/<id>/solution.txt` (`#` filled, `.` empty, one line per row).

1. **Counting-DP line solver.** For one line, forward/backward dynamic
   programming counts (capped) how many completions place each block. That
   gives the exact cells forced by every completion *and*, for every cell,
   how many completions fill it vs leave it empty — the exact line
   intersection plus a branching heuristic for free.
2. **Propagation.** A dirty-line worklist: only lines touched by a change
   are re-solved, so a trial deep in the search costs a fraction of a full
   pass.
3. **Probing.** Unknown cells are tried both ways with propagation; a value
   that contradicts is ruled out, and cells both trials settle identically
   are fixed. Candidate cells go most-constrained first.
4. **Search.** Depth-first. At each node the line (row or column) with the
   fewest completions is picked; if it has few placements the search
   branches over whole placements, otherwise it branches on the most
   skewed unknown cell of that line, likelier value first.
5. **Deterministic budgets.** All work is budgeted in counted line solves,
   never in wall-clock time, so two runs answer byte for byte the same.
   An unsolved puzzle still gets a well-formed grid (unknown cells as
   `.`), so every instance is answered in format.

## Local results

Practice set (kit's `grade-local` data), Node 24 on this machine:

| instance | size | solved | work (line solves) | time |
|----------|------|--------|--------------------|------|
| i001 | 22×17 | yes | 212 | 0.01 s |
| i002 | 23×20 | yes | 1,114 | 0.01 s |
| i003 | 30×24 | yes | 438 | 0.01 s |
| i004 | 26×21 | yes | 533 | 0.01 s |
| i005 | 44×43 | yes | 76,331 | 1.27 s |
| i006 | 49×40 | yes | 13,527 | 0.23 s |
| i007 | 61×66 | no | budget (80k) | — |
| i008 | 60×67 | no | budget (80k) | — |
| i009 | 65×69 | no | budget (80k) | — |
| i010 | 65×68 | no | budget (80k) | — |

Practice score **600,000 / 1,000,000** (6 of 10 instances solved) in
**13.5 s** of wall time for the whole set (budget: 60 s). Two runs of the
program on the practice set produce byte-identical outputs. The house
baseline (`line-guess` 1.0.0) scores **200,000** on the same set (solves
only i001 and i003).

Three further sets drawn from the kit generator with fresh seeds score
600,000, 600,000 and 500,000 (6, 6 and 5 of 10 solved). The 60–70
puzzles are genuinely hard for exact search: single-cell trials and even
whole-row placements barely move propagation there (a 61×66 grid still
has ~3,960 unknown cells after pinning its most constrained row), and
they do not solve even at millions of line solves — so they are left to
a small work budget while the solvable instances are answered quickly.
One 40–50 puzzle in four sets (set c, i005) is likewise probe-resistant
and unsolved.

## Run locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Grade with the kit (from the kit directory):

```sh
node cli/makefun.mjs grade-local --kit . --bot <this repository> --driver process
```
