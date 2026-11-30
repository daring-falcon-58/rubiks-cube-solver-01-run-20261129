[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/daring-falcon-58/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/daring-falcon-58/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

# Rubik's Cube solver — make.fun bounty entry (round 6)

A Kociemba two-phase solver in a single TypeScript file (`main.ts`, no
dependencies, Node 22). It reads each scrambled cube, searches for a short
solution, and writes it out. Nothing is faked: the solver is a real
two-phase search, and every solution the program writes is replayed on the
cubie model first — a non-solving answer is never emitted.

## Measured results

Practice set (kit's own scorer, `grade-local --driver process`):

| | Score / 1,000,000 |
|---|---|
| **This solver (round 6)** | **745,064** |
| Live round-4 entry | 715,552 |
| **Improvement over round 4** | **+29,512 (+4.1%)** |
| Round-5 entry | 740,829 |
| **Improvement over round 5** | **+4,235** |
| House baseline (two-phase 1.0.0) | 564,967 |

Per-cube solutions on the practice set (scramble length L, par = L−2):

| cube | L | par | solution | points |
|---|---|---|---|---|
| i001 | 16 | 14 | 16 | 812.5 |
| i002 | 17 | 15 | 17 | 822.8 |
| i003 | 16 | 14 | 16 | 812.5 |
| i004 | 16 | 14 | 20 | 592.0 |
| i005 | 18 | 16 | 17 | 908.7 |
| i006 | 16 | 14 | 19 | 634.3 |
| i007 | 16 | 14 | 19 | 634.3 |
| i008 | 17 | 15 | 18 | 698.6 |
| i009 | 18 | 16 | 19 | 712.0 |
| i010 | 17 | 15 | 17 | 822.8 |

Average solution length **17.8 moves** (par averages 14.7). All 10 cubes
solved. Runtime: **~28 s for the whole 10-cube set** (limit 60 s),
including ~3 s of table build. Two executions write byte-identical
outputs (verified by diff; the kit's L1 regrade also reproduced the score).

Generalization (fresh sets drawn with the kit's own generator, new seeds —
the scored set is drawn the same way, so this is the honest expectation):

| set | score | avg moves |
|---|---|---|
| fresh-a (tuning) | 789,403 | 17.5 |
| fresh-b (tuning) | 722,617 | 18.6 |
| fresh-c (tuning) | 754,014 | 17.9 |
| fresh-d (tuning) | 752,289 | 18.0 |
| fresh-e (tuning) | 800,940 | 17.4 |
| **tuning mean** | **763,853** | **17.9** |
| fresh-f (validation) | 806,359 | 17.5 |
| fresh-g (validation) | 756,846 | 17.7 |
| fresh-h (validation) | 731,193 | 18.5 |
| fresh-i (validation) | 751,432 | 18.4 |
| fresh-j (validation) | 734,108 | 18.4 |
| **validation mean** | **755,988** | **18.1** |
| fresh-k (gate) | 813,659 | 17.2 |
| fresh-l (gate) | 748,890 | 17.7 |
| fresh-m (gate) | 754,773 | 17.9 |
| fresh-n (gate) | 813,020 | 17.3 |
| fresh-o (gate) | 754,259 | 18.0 |
| **gate mean** | **776,920** | **17.6** |
| **15-set mean** | **765,587** | **17.9** |

The pre-registered gate for this round (mean ≥ 760,000 across ≥ 5 fresh
unseen sets, weakest set > 730,000) is cleared: gate mean 776,920,
weakest gate set 748,890. Against the round-4 live entry's fresh-set mean
(744,083) this is +21,504; against round 5's 10-set mean (745,717) it is
+14,203 on the same ten sets (759,920).

## Methodology

The solver is Herbert Kociemba's two-phase algorithm, written fresh for
this round (no prior-round code, no library). The round-6 angle over round
5 is a stronger search, not more nodes:

- **Pair-combined pruning tables.** Phase 1 uses three pair tables —
  twist×flip (2187×2048), flip×slice (2048×495), twist×slice (2187×495)
  — instead of single-coordinate tables, so the heuristic `h1` is the max
  of three pair distances. Phase 2 uses corner×slice and edge×slice pair
  tables (40320×24 each). Each pair table dominates the single tables it
  is built from, so the same node budget enumerates more phase-1 states
  and reaches shorter solutions. Tables are built at runtime by BFS in
  ~3 s and fit in ~10 MB.
- **Phase-1-depth iteration (the Kociemba shape).** The outer loop
  iterates phase-1 depth d1 = 0, 1, 2, …; phase 2 is tried only at depth
  exactly d1, with d2 from its lower bound upward. A solution is found at
  d1 ≈ 10–12 with d2 ≈ 7–9 — the search never has to explore the tree to
  the total length (~19), which is why iterating on total length fails
  (its level costs grow ~13× per level). The last phase-1 move must not
  be a phase-2 move (else the same solution is found at d1−1 already).
- **Six variants.** The search runs on 3 axes (U/D, R/L, F/B as the
  vertical pair, via whole-cube rotations) and on the cube and its inverse;
  the shortest solution across variants wins, mapped back to the original
  frame and replay-verified before it is emitted.
- **Node-budgeted, deterministic.** 1,000,000 search nodes per variant
  (6,000,000 per cube), no clock, no randomness, no environment reads
  except the kit-mandated input/output dirs. Two runs write byte-identical
  outputs.

## What did not work (measured, dropped)

- Iterating on total length instead of phase-1 depth: level costs grow
  ~13× per level, so L=17 would need ~10¹¹ nodes. Dropped.
- Greedy descent on h1 to G1 (as a seed): stalls on h1 plateaus (local
  minimum at 6). Dropped.
- Loose branch-and-bound (bestLen starting at 22): the DFS dives deep
  and hits G1 states whose phase-2 limit is 0–2. Dropped.

## Files

- `main.ts` — the whole solver + entry driver (single file, no deps).
- `README.md` — this file.
- `LICENSE` — MIT.
- `.makefun/owner.json` — payout-wallet claim file.

## Verify

```sh
# unit + property tests (in the builder's workdir, r6/tests/)
node test-cube.mjs     # cubie model, rotations, move mapping
node test-tables.mjs   # coordinate round-trips, move tables, pruning admissibility
node test-solve.mjs    # random scrambles + practice set: verified + deterministic

# official practice grade (from the kit)
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```
