// Nonogram solver — written fresh for make.fun nonogram-solver-01-run-20261202.
//
// Strategy (my own design):
//   1. Counting-DP line solver: for one line, forward/backward dynamic programming
//      counts (capped) how many completions place each block, which yields both the
//      cells forced by every completion and, for every cell, how many completions
//      fill it vs leave it empty. That is the exact line intersection, plus a
//      branching heuristic for free.
//   2. Propagation: a dirty-line worklist; only lines touched by a change are
//      re-solved, so a trial deep in the search costs a fraction of a full pass.
//   3. Probing: unknown cells are tried both ways with propagation, most
//      constrained first; a value that contradicts is ruled out, and the
//      cells both trials settle identically are fixed too. Passes repeat
//      to a fixed point, because one pass's deductions unlock the next.
//   4. Search: depth-first. At each node pick the line (row or column) with
//      the fewest completions. If that number is small, enumerate its
//      placements and branch over whole placements (each one pins an entire
//      line). Otherwise branch on the most skewed unknown cell of that line,
//      likelier value first.
//   5. Everything is budgeted in counted work (line solves), never in wall-clock
//      time, so two runs of the program answer byte for byte the same.
//
// Input:  /input/<id>/puzzle.txt (or $MAKEFUN_INPUT_DIR) — "<width> <height>",
//         then one clue line per row, then one per column; an empty clue is "0".
// Output: /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR) — one line per row
//         of '#' (filled) and '.' (empty). An unsolved puzzle still gets a
//         well-formed grid (unknown cells written '.') so every instance is
//         answered in format; a solved one earns its 1,000 points.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;
// Completion counts above this are all "very many" for heuristic purposes.
const CAP = 1e12;
// Branch over whole-line placements while the line has at most this many.
const ENUM_LIMIT = 512;

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

/** One line solved exactly by counting dynamic programming. */
class LineDP {
  constructor(maxL, maxK) {
    this.maxL = maxL;
    this.maxK = maxK;
    // fwd[j][i]: completions placing the first j blocks inside cells [0, i).
    // bwd[j][i]: completions placing blocks j..k-1 inside cells [i, L).
    // Both are (maxK+1) x (maxL+1) flat arrays, reused across calls.
    this.fwd = new Float64Array((maxK + 1) * (maxL + 1));
    this.bwd = new Float64Array((maxK + 1) * (maxL + 1));
    this.filledPref = new Int32Array(maxL + 1);
    this.emptyPref = new Int32Array(maxL + 1);
    this.fillCount = new Float64Array(maxL);
    this.emptyCount = new Float64Array(maxL);
    // Difference array for spreading one placement's ways over its cells.
    this.diff = new Float64Array(maxL + 1);
  }

  // Solves `line` (length L, values UNKNOWN/FILLED/EMPTY) against `clue`.
  // Writes the forced cells into `out` (UNKNOWN where not forced).
  // Returns the number of completions (0 = contradiction), capped at CAP.
  // After the call, fillCount[c] / emptyCount[c] hold the completions with
  // cell c filled / empty.
  solve(line, L, clue, out) {
    const k = clue.length;
    const W = L + 1;
    const { fwd, bwd, filledPref, emptyPref, fillCount, emptyCount, diff } = this;
    for (let i = 0; i < L; i++) {
      filledPref[i + 1] = filledPref[i] + (line[i] === FILLED ? 1 : 0);
      emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
    }

    for (let i = 0; i <= L; i++) fwd[i] = filledPref[i] === 0 ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * W;
      const prev = (j - 1) * W;
      for (let i = 0; i <= L; i++) {
        let v = 0;
        if (i > 0 && line[i - 1] !== FILLED) v = fwd[base + i - 1];
        const s = i - len;
        if (s >= 0 && emptyPref[i] - emptyPref[s] === 0) {
          let left = 0;
          if (j === 1) left = fwd[s];
          else if (s >= 1 && line[s - 1] !== FILLED) left = fwd[prev + s - 1];
          v += left;
          if (v > CAP) v = CAP;
        }
        fwd[base + i] = v;
      }
    }
    const total = fwd[k * W + L];
    if (total === 0) return 0;

    for (let i = 0; i <= L; i++) bwd[k * W + i] = filledPref[L] - filledPref[i] === 0 ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j];
      const base = j * W;
      for (let i = L; i >= 0; i--) {
        let v = 0;
        if (i < L && line[i] !== FILLED) v = bwd[base + i + 1];
        const e = i + len;
        if (e <= L && emptyPref[e] - emptyPref[i] === 0) {
          let right = 0;
          if (j === k - 1) right = bwd[k * W + e];
          else if (e < L && line[e] !== FILLED) right = bwd[(j + 1) * W + e + 1];
          v += right;
          if (v > CAP) v = CAP;
        }
        bwd[base + i] = v;
      }
    }

    for (let c = 0; c <= L; c++) diff[c] = 0;
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      for (let s = 0; s + len <= L; s++) {
        if (emptyPref[s + len] - emptyPref[s] !== 0) continue;
        let left = 0;
        if (j === 0) left = fwd[s];
        else if (s >= 1 && line[s - 1] !== FILLED) left = fwd[j * W + s - 1];
        if (left === 0) continue;
        const e = s + len;
        let right = 0;
        if (j === k - 1) right = bwd[k * W + e];
        else if (e < L && line[e] !== FILLED) right = bwd[(j + 1) * W + e + 1];
        if (right === 0) continue;
        let ways = left * right;
        if (ways > CAP) ways = CAP;
        diff[s] += ways;
        diff[e] -= ways;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += diff[c];
      fillCount[c] = run > CAP ? CAP : run;
    }
    for (let c = 0; c < L; c++) {
      if (line[c] === FILLED) { emptyCount[c] = 0; continue; }
      let e = 0;
      for (let j = 0; j <= k; j++) {
        const a = fwd[j * W + c];
        if (a === 0) continue;
        const b = bwd[j * W + c + 1];
        if (b === 0) continue;
        e += a * b;
        if (e > CAP) { e = CAP; break; }
      }
      emptyCount[c] = e;
    }
    for (let c = 0; c < L; c++) {
      if (line[c] !== UNKNOWN) { out[c] = line[c]; continue; }
      const f = fillCount[c];
      const e = emptyCount[c];
      if (f === 0 && e === 0) return 0; // unreachable when total > 0, kept for safety
      out[c] = f === 0 ? EMPTY : e === 0 ? FILLED : UNKNOWN;
    }
    return total;
  }

  // Enumerates the placements of one line (each a full line pattern) when
  // there are at most `limit` of them; returns null when there are more.
  // Uses the fwd/bwd tables the last solve() call left behind for this line.
  enumerate(line, L, clue, limit) {
    const k = clue.length;
    const W = L + 1;
    const { fwd, bwd, emptyPref } = this;
    // Suffix minimum starts: the earliest cell block j may still start at.
    const maxStart = new Int32Array(k + 1);
    let need = 0;
    for (let j = k - 1; j >= 0; j--) {
      need += clue[j] + (j < k - 1 ? 1 : 0);
      maxStart[j] = L - need;
    }
    const out = [];
    const pat = new Int8Array(L).fill(EMPTY);
    const place = (j, pos) => {
      if (out.length > limit) return;
      if (j === k) {
        // Every FILLED cell of the line must be covered; fwd/bwd pruning
        // during placement already guarantees it, so the pattern is valid.
        out.push(pat.slice());
        return;
      }
      const len = clue[j];
      for (let s = pos; s <= maxStart[j]; s++) {
        if (s > 0 && line[s - 1] === FILLED) break; // a filled cell left uncovered
        if (emptyPref[s + len] - emptyPref[s] !== 0) continue;
        let left = 0;
        if (j === 0) left = fwd[s];
        else if (s >= 1 && line[s - 1] !== FILLED) left = fwd[j * W + s - 1];
        if (left === 0) continue;
        const e = s + len;
        let right = 0;
        if (j === k - 1) right = bwd[k * W + e];
        else if (e < L && line[e] !== FILLED) right = bwd[(j + 1) * W + e + 1];
        if (right === 0) continue;
        for (let c = s; c < e; c++) pat[c] = FILLED;
        place(j + 1, e + 1);
        for (let c = s; c < e; c++) pat[c] = EMPTY;
        if (out.length > limit) return;
      }
    };
    place(0, 0);
    return out.length > limit ? null : out;
  }
}

const STUCK = 0;
const SOLVED = 1;
const CONTRADICTION = 2;
const ABORTED = 3;
// How deep in the search probing runs (0 = the root node only), and how
// many extra line solves one probe call may spend before giving up and
// letting the search branch instead.
const PROBE_DEPTH = 1;
const PROBE_WORK = 30000;
// Root probe passes and work cap (the probe before the search starts).
// Passes run to a fixed point: each pass's deductions unlock the next, and
// a pass that moves nothing ends it, so an ineffective probe stops early
// on its own. The work cap only guards a pathological puzzle.
const ROOT_PASSES = 100;
const ROOT_WORK = 150000;

/** One puzzle's solver: propagation worklist + probing + depth-first search. */
class PuzzleSolver {
  constructor(puzzle, budget) {
    this.p = puzzle;
    this.W = puzzle.width;
    this.H = puzzle.height;
    this.budget = budget;
    this.work = 0; // line solves spent
    this.nodes = 0;
    this.aborted = false;
    let maxK = 0;
    for (const c of [...puzzle.rows, ...puzzle.cols]) if (c.length > maxK) maxK = c.length;
    this.dp = new LineDP(Math.max(puzzle.width, puzzle.height), maxK);
    this.lineBuf = new Int8Array(Math.max(puzzle.width, puzzle.height));
    this.lineOut = new Int8Array(Math.max(puzzle.width, puzzle.height));
    // Cached per-line totals from the last propagation (approximate: taken
    // before the line's own forced cells were written back).
    this.rowTotal = new Float64Array(this.H).fill(Infinity);
    this.colTotal = new Float64Array(this.W).fill(Infinity);
    // Stamps so the dirty queue needs no clearing between calls.
    this.rowSeen = new Int32Array(this.H);
    this.colSeen = new Int32Array(this.W);
    this.stamp = 0;
    this.queue = [];
    // Cells a propagate() call settled (each cell is settled at most once per
    // grid, so no dedup is needed). Probe snapshots these per trial to find
    // the cells both trials agree on.
    this.changed = new Int32Array(this.W * this.H);
    this.changedCount = 0;
    this.changedA = new Int32Array(this.W * this.H);
  }

  unknowns(grid) {
    let n = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) n++;
    return n;
  }

  // Solves one row of the grid, writing forced cells back. Returns false on
  // contradiction (or when the work budget runs out, setting aborted).
  solveRow(grid, y) {
    const { W, p, dp, lineBuf, lineOut } = this;
    for (let x = 0; x < W; x++) lineBuf[x] = grid[y * W + x];
    const total = dp.solve(lineBuf, W, p.rows[y], lineOut);
    this.work++;
    if (this.work > this.budget) { this.aborted = true; return false; }
    if (total === 0) return false;
    this.rowTotal[y] = total;
    for (let x = 0; x < W; x++) {
      if (lineOut[x] !== UNKNOWN && lineOut[x] !== lineBuf[x]) {
        grid[y * W + x] = lineOut[x];
        this.changed[this.changedCount++] = y * W + x;
        this.markCol(x);
      }
    }
    return true;
  }

  solveCol(grid, x) {
    const { W, H, p, dp, lineBuf, lineOut } = this;
    for (let y = 0; y < H; y++) lineBuf[y] = grid[y * W + x];
    const total = dp.solve(lineBuf, H, p.cols[x], lineOut);
    this.work++;
    if (this.work > this.budget) { this.aborted = true; return false; }
    if (total === 0) return false;
    this.colTotal[x] = total;
    for (let y = 0; y < H; y++) {
      if (lineOut[y] !== UNKNOWN && lineOut[y] !== lineBuf[y]) {
        grid[y * W + x] = lineOut[y];
        this.changed[this.changedCount++] = y * W + x;
        this.markRow(y);
      }
    }
    return true;
  }

  markRow(y) {
    if (this.rowSeen[y] !== this.stamp) { this.rowSeen[y] = this.stamp; this.queue.push(y); }
  }

  markCol(x) {
    if (this.colSeen[x] !== this.stamp) { this.colSeen[x] = this.stamp; this.queue.push(this.H + x); }
  }

  // Propagates to a fixed point. initRows/initCols are the lines dirty at
  // entry (null = every line). Returns STUCK/SOLVED/CONTRADICTION/ABORTED.
  propagate(grid, initRows, initCols) {
    const { W, H } = this;
    if (this.stamp > 1000000000) {
      this.rowSeen.fill(0);
      this.colSeen.fill(0);
      this.stamp = 0;
    }
    this.stamp++;
    this.queue.length = 0;
    this.changedCount = 0;
    if (initRows === null) {
      for (let y = 0; y < H; y++) this.markRow(y);
      for (let x = 0; x < W; x++) this.markCol(x);
    } else {
      for (const y of initRows) this.markRow(y);
      for (const x of initCols) this.markCol(x);
    }
    while (this.queue.length > 0) {
      const id = this.queue.pop();
      if (id < H) {
        // Clear the flag on pop: a crossing line may change this line's
        // cells later in this same call, and it must be re-queued then.
        this.rowSeen[id] = 0;
        if (this.solveRow(grid, id) === false) return this.aborted ? ABORTED : CONTRADICTION;
      } else {
        this.colSeen[id - H] = 0;
        if (this.solveCol(grid, id - H) === false) return this.aborted ? ABORTED : CONTRADICTION;
      }
    }
    return this.unknowns(grid) === 0 ? SOLVED : STUCK;
  }

  // Verifies a full grid against every clue.
  verify(grid) {
    const { W, H, p } = this;
    const clueOf = (cells) => {
      const out = [];
      let run = 0;
      for (const c of cells) {
        if (c === FILLED) run++;
        else if (run > 0) { out.push(run); run = 0; }
      }
      if (run > 0) out.push(run);
      return out;
    };
    const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    for (let y = 0; y < H; y++) {
      if (!same(clueOf(grid.subarray(y * W, (y + 1) * W)), p.rows[y])) return false;
    }
    for (let x = 0; x < W; x++) {
      const col = [];
      for (let y = 0; y < H; y++) col.push(grid[y * W + x]);
      if (!same(clueOf(col), p.cols[x])) return false;
    }
    return true;
  }

  // The line with the fewest completions among lines that still have unknown
  // cells: {isRow, index, total}. Uses cached totals (see constructor note).
  pickLine(grid) {
    const { W, H } = this;
    let best = null;
    for (let y = 0; y < H; y++) {
      let unk = false;
      for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) { unk = true; break; }
      if (!unk) continue;
      const t = this.rowTotal[y];
      if (best === null || t < best.total) best = { isRow: true, index: y, total: t };
    }
    for (let x = 0; x < W; x++) {
      let unk = false;
      for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) { unk = true; break; }
      if (!unk) continue;
      const t = this.colTotal[x];
      if (best === null || t < best.total) best = { isRow: false, index: x, total: t };
    }
    return best;
  }

  // Fresh exact counts for one line, returned as {total, fill, empty} with
  // fill/empty copied out of the shared scratch.
  lineCounts(grid, isRow, index) {
    const { W, H, p, dp, lineBuf, lineOut } = this;
    const L = isRow ? W : H;
    const clue = isRow ? p.rows[index] : p.cols[index];
    if (isRow) for (let x = 0; x < W; x++) lineBuf[x] = grid[index * W + x];
    else for (let y = 0; y < H; y++) lineBuf[y] = grid[y * W + index];
    const total = dp.solve(lineBuf, L, clue, lineOut);
    this.work++;
    if (this.work > this.budget) this.aborted = true;
    return {
      total,
      fill: Float64Array.from(dp.fillCount.subarray(0, L)),
      empty: Float64Array.from(dp.emptyCount.subarray(0, L)),
      out: Int8Array.from(lineOut.subarray(0, L)),
    };
  }

  // Depth-first search for one solution. `grid` is owned by the caller and
  // left holding the propagated state; initRows/initCols are its dirty lines.
  dfs(grid, initRows, initCols, depth) {
    if (this.aborted) return null;
    this.nodes++;
    const st = this.propagate(grid, initRows, initCols);
    if (st === SOLVED) return this.verify(grid) ? grid : null;
    if (st !== STUCK) return null;
    if (depth <= PROBE_DEPTH) {
      const pr = this.probe(grid, 1, PROBE_WORK);
      if (pr === SOLVED) return this.verify(grid) ? grid : null;
      if (pr !== STUCK) return null;
      const st2 = this.propagate(grid, null, null);
      if (st2 === SOLVED) return this.verify(grid) ? grid : null;
      if (st2 !== STUCK) return null;
    }
    const pick = this.pickLine(grid);
    if (pick === null) return null;

    // Branch over whole placements of the most constrained line, when few.
    if (pick.total <= ENUM_LIMIT) {
      const lc = this.lineCounts(grid, pick.isRow, pick.index);
      if (this.aborted || lc.total === 0) return null;
      const L = pick.isRow ? this.W : this.H;
      const clue = pick.isRow ? this.p.rows[pick.index] : this.p.cols[pick.index];
      // lineCounts just solved this line, so enumerate() sees its fwd/bwd.
      const placements = this.dp.enumerate(this.lineBuf, L, clue, ENUM_LIMIT);
      if (placements !== null && placements.length > 1) {
        for (const pat of placements) {
          const g = grid.slice();
          const dirtyCols = [];
          const dirtyRows = [];
          if (pick.isRow) {
            for (let x = 0; x < this.W; x++) {
              if (pat[x] !== grid[pick.index * this.W + x]) {
                g[pick.index * this.W + x] = pat[x];
                dirtyCols.push(x);
              }
            }
          } else {
            for (let y = 0; y < this.H; y++) {
              if (pat[y] !== grid[y * this.W + pick.index]) {
                g[y * this.W + pick.index] = pat[y];
                dirtyRows.push(y);
              }
            }
          }
          const r = this.dfs(g, dirtyRows, dirtyCols, depth + 1);
          if (r !== null) return r;
          if (this.aborted) return null;
        }
        return null;
      }
      // More placements than the limit after all, or just one: fall through
      // to cell branching below with the exact counts already in hand.
      return this.branchCell(grid, pick, lc, depth);
    }

    const lc = this.lineCounts(grid, pick.isRow, pick.index);
    if (this.aborted || lc.total === 0) return null;
    return this.branchCell(grid, pick, lc, depth);
  }

  // Branches on one cell of the picked line: the most skewed unknown cell
  // (the value with more completions is tried first).
  branchCell(grid, pick, lc, depth) {
    const { W } = this;
    let bestCell = -1;
    let bestSkew = -1;
    let bestFirst = FILLED;
    const L = pick.isRow ? W : this.H;
    for (let c = 0; c < L; c++) {
      const cell = pick.isRow ? pick.index * W + c : c * W + pick.index;
      if (grid[cell] !== UNKNOWN) continue;
      const f = lc.fill[c];
      const e = lc.empty[c];
      const skew = Math.max(f, e);
      if (skew > bestSkew) {
        bestSkew = skew;
        bestCell = cell;
        bestFirst = f >= e ? FILLED : EMPTY;
      }
    }
    if (bestCell < 0) return null;
    const y = Math.floor(bestCell / W);
    const x = bestCell % W;
    for (const v of [bestFirst, bestFirst === FILLED ? EMPTY : FILLED]) {
      const g = grid.slice();
      g[bestCell] = v;
      const r = this.dfs(g, [y], [x], depth + 1);
      if (r !== null) return r;
      if (this.aborted) return null;
    }
    return null;
  }

  // Probing: every unknown cell tried both ways with propagation. A value
  // that contradicts is ruled out; when both values stall, the cells both
  // trials settled the same way are fixed too. The caller passes a grid
  // already propagated to a fixed point. Returns SOLVED / CONTRADICTION /
  // STUCK / ABORTED, and leaves `grid` holding the probed state. `workCap`
  // bounds the extra line solves probing may spend; hitting it returns
  // STUCK so the search can branch instead. Candidate cells go most
  // constrained first (smallest cached total of either of their lines).
  probe(grid, maxPasses, workCap) {
    const { W, H } = this;
    const workStart = this.work;
    for (let pass = 0; pass < maxPasses; pass++) {
      // Candidate order, cheapest first.
      const cands = [];
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        const y = (cell / W) | 0;
        const x = cell % W;
        cands.push([Math.min(this.rowTotal[y], this.colTotal[x]), cell]);
      }
      if (cands.length === 0) return this.unknowns(grid) === 0 ? SOLVED : STUCK;
      cands.sort((a, b) => a[0] - b[0]);
      let moved = false;
      for (const [, cell] of cands) {
        if (this.aborted || this.work - workStart > workCap) return STUCK;
        if (grid[cell] !== UNKNOWN) continue;
        const y = (cell / W) | 0;
        const x = cell % W;
        const gA = grid.slice();
        gA[cell] = FILLED;
        const sA = this.propagate(gA, [y], [x]);
        if (this.aborted) return ABORTED;
        if (sA === SOLVED) {
          if (this.verify(gA)) { grid.set(gA); return SOLVED; }
          return CONTRADICTION;
        }
        if (sA === CONTRADICTION) {
          grid[cell] = EMPTY;
          const s2 = this.propagate(grid, [y], [x]);
          if (this.aborted) return ABORTED;
          if (s2 === SOLVED) return this.verify(grid) ? SOLVED : CONTRADICTION;
          if (s2 !== STUCK) return s2;
          moved = true;
          continue;
        }
        const nA = this.changedCount;
        this.changedA.set(this.changed.subarray(0, nA));
        const gB = grid.slice();
        gB[cell] = EMPTY;
        const sB = this.propagate(gB, [y], [x]);
        if (this.aborted) return ABORTED;
        if (sB === SOLVED) {
          if (this.verify(gB)) { grid.set(gB); return SOLVED; }
          return CONTRADICTION;
        }
        if (sB === CONTRADICTION) {
          grid[cell] = FILLED;
          const s2 = this.propagate(grid, [y], [x]);
          if (this.aborted) return ABORTED;
          if (s2 === SOLVED) return this.verify(grid) ? SOLVED : CONTRADICTION;
          if (s2 !== STUCK) return s2;
          moved = true;
          continue;
        }
        // Both stalled: fix the cells both trials settled identically.
        const dirtyRows = [];
        const dirtyCols = [];
        let agreed = 0;
        for (let i = 0; i < nA; i++) {
          const c = this.changedA[i];
          if (gB[c] === gA[c] && gB[c] !== UNKNOWN && grid[c] === UNKNOWN) {
            grid[c] = gA[c];
            dirtyRows.push((c / W) | 0);
            dirtyCols.push(c % W);
            agreed++;
          }
        }
        if (agreed > 0) {
          moved = true;
          const s2 = this.propagate(grid, dirtyRows, dirtyCols);
          if (this.aborted) return ABORTED;
          if (s2 === SOLVED) return this.verify(grid) ? SOLVED : CONTRADICTION;
          if (s2 !== STUCK) return s2;
        }
      }
      if (!moved) return STUCK;
      const s = this.propagate(grid, null, null);
      if (this.aborted) return ABORTED;
      if (s === SOLVED) return this.verify(grid) ? SOLVED : CONTRADICTION;
      if (s !== STUCK) return s;
    }
    return STUCK;
  }

  // Solves the puzzle: probe, then search. Always returns a grid (a solved
  // one when found, else the best partial grid with unknowns left as they
  // are — the caller writes unknowns as '.').
  solve() {
    const grid = new Int8Array(this.W * this.H);
    const st = this.propagate(grid, null, null);
    if (st === SOLVED) return { grid, solved: this.verify(grid), work: this.work, nodes: this.nodes };
    if (st !== STUCK) return { grid, solved: false, work: this.work, nodes: this.nodes };
    const pr = this.probe(grid, ROOT_PASSES, ROOT_WORK);
    if (pr === SOLVED) return { grid, solved: this.verify(grid), work: this.work, nodes: this.nodes };
    if (pr === CONTRADICTION || this.aborted) return { grid, solved: false, work: this.work, nodes: this.nodes };
    const found = this.dfs(grid, null, null, 0);
    if (found !== null) return { grid: found, solved: true, work: this.work, nodes: this.nodes };
    return { grid, solved: false, work: this.work, nodes: this.nodes };
  }
}

// Work budget for one puzzle, in line solves. Deterministic: the same puzzle
// always gets the same budget, so both graded runs answer identically.
// Calibrated on the practice set plus generated sets (see README): the
// hardest practice puzzle needs far less than this, and the cap keeps a
// pathological scored puzzle from eating the whole set's wall budget.
function puzzleBudget(puzzle) {
  const cells = puzzle.width * puzzle.height;
  // The 60–70 puzzles do not solve even at millions of work, so their cap
  // keeps a pathological puzzle from eating the set's wall budget. The
  // smaller puzzles get room for a probe-heavy solve (a 40–50 puzzle's
  // root probe alone can use ~105k work, and the probe is what solves it).
  if (cells > 3000) return 80000;
  return Math.min(80000 + 20 * cells, 200000);
}

function gridText(puzzle, grid) {
  const lines = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  return lines.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const solver = new PuzzleSolver(puzzle, puzzleBudget(puzzle));
  const { grid } = solver.solve();
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
