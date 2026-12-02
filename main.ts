// Nonogram solver for the make.fun bounty "Build the best nonogram solver".
//
// Reads every instance under <input>/<id>/puzzle.txt and writes
// <output>/<id>/solution.txt: one line per row, '#' filled, '.' empty.
// Input dirs default to /input and /output (MAKEFUN_INPUT_DIR /
// MAKEFUN_OUTPUT_DIR override them for local runs).
//
// Method: exact line solving by a small automaton DP (a cell is forced when
// every placement of its line's blocks agrees on it), propagated over rows
// and columns to a fixed point, then deterministic backtracking search
// (most-constrained cell first, filled before empty). Propagation is
// incremental: only lines touched by a new cell are re-solved, so a search
// node costs a handful of line solves instead of a whole sweep. All budgets
// are counted in work (line solves, search nodes), never in wall-clock
// time, so two runs are byte-identical. Node 22, standard library only.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

// Work budgets shared across the whole set (all 10 instances), counted in
// deterministic units so the run's cost is bounded by work, not by the clock.
const LINE_BUDGET = 200000;
const NODE_BUDGET = 15000;

let lineSolves = 0;
let nodesUsed = 0;

type Puzzle = {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
};

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split("\n");
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l: string): number[] =>
    l.trim() === "0" ? [] : l.trim().split(/\s+/).map(Number);
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

// ---------------------------------------------------------------------------
// Line solver.
//
// A line of length n with block lengths clue[0..k-1]. A state is (j, r):
// j blocks finished, r cells of the current block filled so far (r = 0 means
// between blocks). From a state, an empty cell moves to (j, 0) only when the
// open block (if any) is complete; a filled cell extends the open block or
// opens the next one. Forward reachability and backward reachability (from
// which an accepting state is reachable) together tell, for each cell,
// which values occur on some complete placement. A cell with only one
// possible value is forced; a cell with none means contradiction.
//
// The state graph depends only on the clue, so it is compiled once per
// distinct clue and cached; the passes themselves use flat integer lists
// with stamp dedup, no per-state object allocation.
// ---------------------------------------------------------------------------
type LineProgram = {
  nStates: number;
  emptySucc: Int16Array;
  filledSucc: Int16Array;
  emptyPred: number[][];
  filledPred: number[][];
  accepts: number[];
};

const linePrograms = new Map<string, LineProgram>();

function getLineProgram(clue: number[]): LineProgram {
  const key = clue.join(",");
  const hit = linePrograms.get(key);
  if (hit) return hit;
  const k = clue.length;
  // State id: j * 128 + r is unwieldy; compact ids: state (j, r) with
  // j in 0..k and r in 0..clue[j-1] (r = 0 only for j = 0).
  const base = new Int32Array(k + 1);
  let nStates = 1; // (0, 0)
  base[0] = 0;
  for (let j = 1; j <= k; j++) {
    base[j] = nStates;
    nStates += clue[j - 1] + 1; // r runs 0..clue[j-1] inclusive
  }
  const id = (j: number, r: number): number => base[j] + r;
  const emptySucc = new Int16Array(nStates).fill(-1);
  const filledSucc = new Int16Array(nStates).fill(-1);
  const emptyPred: number[][] = Array.from({ length: nStates }, () => []);
  const filledPred: number[][] = Array.from({ length: nStates }, () => []);
  const add = (pred: number[][], from: number, to: number): void => {
    pred[to].push(from);
  };
  for (let j = 0; j <= k; j++) {
    const maxR = j === 0 ? 0 : clue[j - 1];
    for (let r = 0; r <= maxR; r++) {
      const s = id(j, r);
      // Empty cell.
      if (r === 0 || r === clue[j - 1]) {
        const t = id(j, 0);
        emptySucc[s] = t;
        add(emptyPred, s, t);
      }
      // Filled cell.
      if (r > 0 && r < clue[j - 1]) {
        const t = id(j, r + 1);
        filledSucc[s] = t;
        add(filledPred, s, t);
      } else if (r === 0 && j < k) {
        const t = id(j + 1, 1);
        filledSucc[s] = t;
        add(filledPred, s, t);
      }
    }
  }
  // A line may end with its last block closed by an empty cell, or end
  // exactly at the last block's final cell, so both states accept.
  const accepts = [id(k, 0)];
  if (k > 0) accepts.push(id(k, clue[k - 1]));
  const prog: LineProgram = { nStates, emptySucc, filledSucc, emptyPred, filledPred, accepts };
  linePrograms.set(key, prog);
  return prog;
}

function solveLine(clue: number[], cells: Int8Array): { ok: boolean; forced: Int8Array } {
  lineSolves++;
  const n = cells.length;
  const prog = getLineProgram(clue);
  const { nStates, emptySucc, filledSucc, emptyPred, filledPred, accepts } = prog;

  const seen = new Int32Array(nStates);
  let gen = 1;
  // forward[i] = reachable states after the first i cells.
  const forward: number[][] = new Array(n + 1);
  forward[0] = [0];
  for (let i = 0; i < n; i++) {
    gen++;
    const cur: number[] = [];
    for (const s of forward[i]) {
      if (cells[i] !== FILLED) {
        const t = emptySucc[s];
        if (t >= 0 && seen[t] !== gen) {
          seen[t] = gen;
          cur.push(t);
        }
      }
      if (cells[i] !== EMPTY) {
        const t = filledSucc[s];
        if (t >= 0 && seen[t] !== gen) {
          seen[t] = gen;
          cur.push(t);
        }
      }
    }
    forward[i + 1] = cur;
    if (cur.length === 0) return { ok: false, forced: new Int8Array(n) };
  }
  let reachable = false;
  for (const a of accepts) if (forward[n].includes(a)) reachable = true;
  if (!reachable) return { ok: false, forced: new Int8Array(n) };

  // backward[i] = states from which an accepting state is reachable using
  // cells i..n-1, built from predecessors of backward[i+1].
  const backward: number[][] = new Array(n + 1);
  backward[n] = accepts;
  const bseen = new Int32Array(nStates);
  let bgen = 1;
  for (let i = n - 1; i >= 0; i--) {
    bgen++;
    const cur: number[] = [];
    for (const t of backward[i + 1]) {
      if (cells[i] !== FILLED) {
        for (const p of emptyPred[t]) {
          if (bseen[p] !== bgen) {
            bseen[p] = bgen;
            cur.push(p);
          }
        }
      }
      if (cells[i] !== EMPTY) {
        for (const p of filledPred[t]) {
          if (bseen[p] !== bgen) {
            bseen[p] = bgen;
            cur.push(p);
          }
        }
      }
    }
    backward[i] = cur;
  }

  const forced = new Int8Array(n).fill(UNKNOWN);
  const inBwd = new Uint8Array(nStates);
  for (let i = 0; i < n; i++) {
    if (cells[i] !== UNKNOWN) continue;
    inBwd.fill(0);
    for (const s of backward[i + 1]) inBwd[s] = 1;
    let canEmpty = false;
    let canFilled = false;
    for (const s of forward[i]) {
      const te = emptySucc[s];
      if (te >= 0 && inBwd[te]) canEmpty = true;
      const tf = filledSucc[s];
      if (tf >= 0 && inBwd[tf]) canFilled = true;
      if (canEmpty && canFilled) break;
    }
    if (!canEmpty && !canFilled) return { ok: false, forced: new Int8Array(n) };
    if (canFilled && !canEmpty) forced[i] = FILLED;
    else if (canEmpty && !canFilled) forced[i] = EMPTY;
  }
  return { ok: true, forced };
}

// ---------------------------------------------------------------------------
// Incremental propagation: queue holds dirty lines as [isRow, index].
// Solving a line that forces new cells dirties the perpendicular lines.
// Returns false on contradiction, or when the work budget runs out.
// ---------------------------------------------------------------------------
function propagate(grid: Int8Array, p: Puzzle, queue: number[]): boolean {
  const { width, height } = p;
  const rowCells = new Int8Array(width);
  const colCells = new Int8Array(height);
  const dirtyR = new Uint8Array(height);
  const dirtyC = new Uint8Array(width);
  let head = 0;
  // queue entries are encoded: row y -> y, column x -> height + x.
  const markRow = (y: number): void => {
    if (!dirtyR[y]) {
      dirtyR[y] = 1;
      queue.push(y);
    }
  };
  const markCol = (x: number): void => {
    if (!dirtyC[x]) {
      dirtyC[x] = 1;
      queue.push(height + x);
    }
  };
  while (head < queue.length) {
    const code = queue[head++];
    if (lineSolves >= LINE_BUDGET) return false;
    if (code < height) {
      const y = code;
      dirtyR[y] = 0;
      for (let x = 0; x < width; x++) rowCells[x] = grid[y * width + x];
      const { ok, forced } = solveLine(p.rows[y], rowCells);
      if (!ok) return false;
      for (let x = 0; x < width; x++) {
        if (forced[x] !== UNKNOWN && grid[y * width + x] === UNKNOWN) {
          grid[y * width + x] = forced[x];
          markCol(x);
        }
      }
    } else {
      const x = code - height;
      dirtyC[x] = 0;
      for (let y = 0; y < height; y++) colCells[y] = grid[y * width + x];
      const { ok, forced } = solveLine(p.cols[x], colCells);
      if (!ok) return false;
      for (let y = 0; y < height; y++) {
        if (forced[y] !== UNKNOWN && grid[y * width + x] === UNKNOWN) {
          grid[y * width + x] = forced[y];
          markRow(y);
        }
      }
    }
  }
  return true;
}

function fullQueue(p: Puzzle): number[] {
  const q: number[] = [];
  for (let y = 0; y < p.height; y++) q.push(y);
  for (let x = 0; x < p.width; x++) q.push(p.height + x);
  return q;
}

function isSolved(grid: Int8Array): boolean {
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return false;
  return true;
}

// Pick the unknown cell whose row and column together have the fewest other
// unknown cells (most constrained first). Ties break by row, then column,
// so the choice is deterministic.
function pickCell(grid: Int8Array, p: Puzzle): number {
  const { width, height } = p;
  const rowUnknown = new Int32Array(height);
  const colUnknown = new Int32Array(width);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (grid[y * width + x] === UNKNOWN) {
        rowUnknown[y]++;
        colUnknown[x]++;
      }
    }
  }
  let best = -1;
  let bestScore = Infinity;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (grid[y * width + x] !== UNKNOWN) continue;
      const score = rowUnknown[y] + colUnknown[x];
      if (score < bestScore) {
        bestScore = score;
        best = y * width + x;
      }
    }
  }
  return best;
}

function search(grid: Int8Array, p: Puzzle): Int8Array | null {
  if (!propagate(grid, p, fullQueue(p))) return null;
  if (isSolved(grid)) return grid;
  return branch(grid, p);
}

function branch(grid: Int8Array, p: Puzzle): Int8Array | null {
  if (nodesUsed >= NODE_BUDGET || lineSolves >= LINE_BUDGET) return null;
  nodesUsed++;
  const cell = pickCell(grid, p);
  if (cell < 0) return grid;
  const y = Math.floor(cell / p.width);
  const x = cell % p.width;
  for (const value of [FILLED, EMPTY]) {
    const next = Int8Array.from(grid);
    next[cell] = value;
    if (!propagate(next, p, [y, p.height + x])) continue;
    if (isSolved(next)) return next;
    const solved = branch(next, p);
    if (solved !== null) return solved;
    if (nodesUsed >= NODE_BUDGET || lineSolves >= LINE_BUDGET) return null;
  }
  return null;
}

function solvePuzzle(p: Puzzle): Int8Array {
  const grid = new Int8Array(p.width * p.height).fill(UNKNOWN);
  const solved = search(grid, p);
  if (solved !== null) return solved;
  // Budget exhausted or no solution found under it: answer in the required
  // format anyway (unknown cells left empty) so the instance stays answered.
  const fallback = Int8Array.from(grid);
  for (let i = 0; i < fallback.length; i++) if (fallback[i] === UNKNOWN) fallback[i] = EMPTY;
  return fallback;
}

function render(grid: Int8Array, p: Puzzle): string {
  const lines: string[] = [];
  for (let y = 0; y < p.height; y++) {
    let line = "";
    for (let x = 0; x < p.width; x++) line += grid[y * p.width + x] === FILLED ? "#" : ".";
    lines.push(line);
  }
  return lines.join("\n") + "\n";
}

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  const ids = readdirSync(inputDir)
    .filter((d) => /^i\d+$/.test(d) && existsSync(join(inputDir, d, "puzzle.txt")))
    .sort();
  for (const id of ids) {
    const text = readFileSync(join(inputDir, id, "puzzle.txt"), "utf8");
    const puzzle = parsePuzzle(text);
    const grid = solvePuzzle(puzzle);
    const outDir = join(outputDir, id);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "solution.txt"), render(grid, puzzle), "utf8");
  }
}

main();
