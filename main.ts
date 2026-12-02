// Nonogram solver, written for make.fun's "Build the best nonogram solver, 2 December 2026".
// Reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt.
// Method: exact line solving (forward/backward placement DP) to a fixed point,
// targeted probing, then deterministic depth-first search. All budgets are
// counted in line solves, never in wall-clock time, so two runs agree byte
// for byte. Plain JavaScript: Node 22 runs main.ts as it is.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Whole-run work caps (line solves / search nodes). Calibrated on the
// practice set so the slowest execution stays well inside the 60 s wall.
const GLOBAL_WORK = 700000;
const GLOBAL_NODES = 40000;
const MAX_PROBE_TRIALS = 400;

// Reusable scratch for the line solver (never re-entered: solveLine never
// calls propagate, and callers run it strictly sequentially).
const lineScratch = {
  fwd: new Uint8Array(0),
  bwd: new Uint8Array(0),
  preF: new Int32Array(0),
  preE: new Int32Array(0),
  diff: new Int32Array(0),
  size: 0,
};

// ---------- exact line solver ----------
// line: cells (UNKNOWN/FILLED/EMPTY), clue: block lengths.
// Writes the forced value of every cell into out (UNKNOWN where undecided).
// Returns false when no arrangement of the blocks fits the line.
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const need = (k + 1) * (L + 1);
  if (lineScratch.size < need) {
    lineScratch.fwd = new Uint8Array(need);
    lineScratch.bwd = new Uint8Array(need);
    lineScratch.size = need;
  }
  if (lineScratch.preF.length < L + 1) {
    lineScratch.preF = new Int32Array(L + 1);
    lineScratch.preE = new Int32Array(L + 1);
    lineScratch.diff = new Int32Array(L + 1);
  }
  const fwd = lineScratch.fwd;
  const bwd = lineScratch.bwd;
  const preF = lineScratch.preF;
  const preE = lineScratch.preE;
  const diff = lineScratch.diff;
  const W = L + 1;
  preF[0] = 0;
  preE[0] = 0;
  for (let i = 0; i < L; i++) {
    preF[i + 1] = preF[i] + (line[i] === FILLED ? 1 : 0);
    preE[i + 1] = preE[i] + (line[i] === EMPTY ? 1 : 0);
  }
  // fwd[j*W+i]: blocks [0..j) fit inside [0,i).
  for (let i = 0; i <= L; i++) fwd[i] = preF[i] === 0 ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const b = j * W;
    const pb = (j - 1) * W;
    fwd[b] = 0;
    for (let i = 1; i <= L; i++) {
      let ok = 0;
      if (fwd[b + i - 1] && line[i - 1] !== FILLED) ok = 1;
      const s = i - len;
      if (!ok && s >= 0 && preE[i] - preE[s] === 0) {
        if (j === 1) ok = fwd[s] ? 1 : 0;
        else if (s >= 1 && line[s - 1] !== FILLED && fwd[pb + s - 1]) ok = 1;
      }
      fwd[b + i] = ok;
    }
  }
  if (!fwd[k * W + L]) return false;
  // bwd[j*W+i]: blocks [j..k) fit inside [i,L).
  for (let i = 0; i <= L; i++) bwd[k * W + i] = preF[L] - preF[i] === 0 ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const b = j * W;
    const nb = (j + 1) * W;
    bwd[b + L] = 0;
    for (let i = L - 1; i >= 0; i--) {
      let ok = 0;
      if (line[i] !== FILLED && bwd[b + i + 1]) ok = 1;
      const e = i + len;
      if (!ok && e <= L && preE[e] - preE[i] === 0) {
        if (j === k - 1) ok = bwd[k * W + e] ? 1 : 0;
        else if (e < L && line[e] !== FILLED && bwd[nb + e + 1]) ok = 1;
      }
      bwd[b + i] = ok;
    }
  }
  // diff marks every cell some valid block placement covers.
  for (let i = 0; i <= L; i++) diff[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    const b = j * W;
    const nb = (j + 1) * W;
    for (let s = 0; s + len <= L; s++) {
      if (preE[s + len] - preE[s] !== 0) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[b + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W + e] === 1 : e < L && line[e] !== FILLED && bwd[nb + e + 1] === 1;
      if (!right) continue;
      diff[s]++;
      diff[e]--;
    }
  }
  let cover = 0;
  for (let c = 0; c < L; c++) {
    cover += diff[c];
    const canF = cover > 0 && line[c] !== EMPTY;
    let canE = false;
    if (line[c] !== FILLED) {
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W + c] && bwd[j * W + c + 1]) { canE = true; break; }
      }
    }
    if (!canF && !canE) return false;
    out[c] = canF && canE ? UNKNOWN : canF ? FILLED : EMPTY;
  }
  return true;
}

// ---------- puzzle helpers ----------

function readPuzzle(text) {
  const lines = text.split('\n').map((s) => s.trim()).filter((s) => s.length > 0);
  const [width, height] = lines[0].split(/\s+/).map(Number);
  const clue = (s) => (s === '0' ? [] : s.split(/\s+/).map(Number));
  const rows = [];
  const cols = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

// True when the fully decided cells match the clue exactly.
function lineMatchesClue(cells, clue) {
  let run = 0;
  let bi = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === FILLED) run++;
    else if (run > 0) {
      if (bi >= clue.length || clue[bi] !== run) return false;
      bi++;
      run = 0;
    }
  }
  if (run > 0) {
    if (bi >= clue.length || clue[bi] !== run) return false;
    bi++;
  }
  return bi === clue.length;
}

function lineClueOf(grid, start, stride, len) {
  const out = [];
  let run = 0;
  for (let i = 0; i < len; i++) {
    const c = grid[start + i * stride];
    if (c === FILLED) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

function sameClue(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function verify(p, grid) {
  const W = p.width;
  const H = p.height;
  for (let y = 0; y < H; y++) {
    if (!sameClue(lineClueOf(grid, y * W, 1, W), p.rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    if (!sameClue(lineClueOf(grid, x, W, H), p.cols[x])) return false;
  }
  return true;
}

function gridText(p, grid) {
  const W = p.width;
  const H = p.height;
  const rows = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += grid[y * W + x] === FILLED ? '#' : '.';
    rows.push(s);
  }
  return rows.join('\n') + '\n';
}

// ---------- propagation ----------

// st: {work, cap, out} shared across the run; work counts line solves.
// dirtyR/dirtyC: Uint8Array flags (1 = needs solving); null means all dirty.
function propagate(p, grid, st, dirtyR, dirtyC) {
  const W = p.width;
  const H = p.height;
  const rowDirty = dirtyR ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyC ?? new Uint8Array(W).fill(1);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  let work = 0;
  for (let changed = true; changed;) {
    changed = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unk = 0;
      for (let x = 0; x < W; x++) {
        const v = grid[y * W + x];
        rowBuf[x] = v;
        if (v === UNKNOWN) unk++;
      }
      if (unk === 0) {
        if (!lineMatchesClue(rowBuf, p.rows[y])) return { status: 'contradiction', work };
        continue;
      }
      if (++st.work > st.cap) { st.out = true; return { status: 'stuck', work }; }
      work++;
      if (!solveLine(rowBuf, p.rows[y], rowOut)) return { status: 'contradiction', work };
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== UNKNOWN && rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          changed = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unk = 0;
      for (let y = 0; y < H; y++) {
        const v = grid[y * W + x];
        colBuf[y] = v;
        if (v === UNKNOWN) unk++;
      }
      if (unk === 0) {
        if (!lineMatchesClue(colBuf, p.cols[x])) return { status: 'contradiction', work };
        continue;
      }
      if (++st.work > st.cap) { st.out = true; return { status: 'stuck', work }; }
      work++;
      if (!solveLine(colBuf, p.cols[x], colOut)) return { status: 'contradiction', work };
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== UNKNOWN && colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          changed = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  }
  return { status: verify(p, grid) ? 'solved' : 'contradiction', work };
}

// ---------- probing ----------

function trialValue(p, grid, cell, value, st) {
  const W = p.width;
  const g = grid.slice();
  g[cell] = value;
  const y = (cell / W) | 0;
  const x = cell % W;
  const dr = new Uint8Array(p.height);
  const dc = new Uint8Array(W);
  dr[y] = 1;
  dc[x] = 1;
  const r = propagate(p, g, st, dr, dc);
  return { grid: g, status: r.status };
}

// Unknown cells on the most constrained lines, deterministic order.
function pickProbeCells(p, grid) {
  const W = p.width;
  const H = p.height;
  const lines = [];
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) n++;
    if (n > 0) lines.push({ isRow: true, idx: y, n });
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) n++;
    if (n > 0) lines.push({ isRow: false, idx: x, n });
  }
  lines.sort((a, b) => a.n - b.n || (a.isRow === b.isRow ? a.idx - b.idx : a.isRow ? -1 : 1));
  const cells = [];
  const seen = new Uint8Array(W * H);
  for (let i = 0; i < lines.length && i < 6 && cells.length < 60; i++) {
    const ln = lines[i];
    if (ln.isRow) {
      for (let x = 0; x < W; x++) {
        const cell = ln.idx * W + x;
        if (grid[cell] === UNKNOWN && !seen[cell]) { seen[cell] = 1; cells.push(cell); }
      }
    } else {
      for (let y = 0; y < H; y++) {
        const cell = y * W + ln.idx;
        if (grid[cell] === UNKNOWN && !seen[cell]) { seen[cell] = 1; cells.push(cell); }
      }
    }
  }
  return cells;
}

function probe(p, grid, st) {
  let r = propagate(p, grid, st);
  if (r.status !== 'stuck' || st.out) return r;
  let trials = 0;
  for (let round = 0; round < 10; round++) {
    const cells = pickProbeCells(p, grid);
    if (cells.length === 0) return { status: 'stuck', work: 0 };
    let moved = false;
    for (const cell of cells) {
      if (grid[cell] !== UNKNOWN) continue;
      if (++trials > MAX_PROBE_TRIALS || st.out) return { status: 'stuck', work: 0 };
      const a = trialValue(p, grid, cell, FILLED, st);
      if (st.out) return { status: 'stuck', work: 0 };
      if (a.status === 'solved') { grid.set(a.grid); return { status: 'solved', work: 0 }; }
      const b = trialValue(p, grid, cell, EMPTY, st);
      if (st.out) return { status: 'stuck', work: 0 };
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return { status: 'solved', work: 0 };
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') {
        return { status: 'contradiction', work: 0 };
      }
      if (a.status === 'contradiction') { grid.set(b.grid); moved = true; break; }
      if (b.status === 'contradiction') { grid.set(a.grid); moved = true; break; }
      let agreed = false;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
          grid[i] = a.grid[i];
          agreed = true;
        }
      }
      if (agreed) { moved = true; break; }
    }
    if (!moved) return { status: 'stuck', work: 0 };
    r = propagate(p, grid, st);
    if (r.status !== 'stuck' || st.out) return r;
  }
  return { status: 'stuck', work: 0 };
}

// ---------- depth-first search ----------

function pickBranch(p, grid) {
  const W = p.width;
  const H = p.height;
  let best = -1;
  let bestN = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    }
    if (n > 0 && n < bestN) { bestN = n; best = first; }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    }
    if (n > 0 && n < bestN) { bestN = n; best = first; }
  }
  return best;
}

function dfs(p, grid, st, dirtyR, dirtyC) {
  if (st.out) return null;
  const r = propagate(p, grid, st, dirtyR, dirtyC);
  if (st.out) return null;
  if (r.status === 'contradiction') return null;
  if (r.status === 'solved') return grid;
  if (++st.nodes > st.maxNodes) { st.out = true; return null; }
  const cell = pickBranch(p, grid);
  if (cell < 0) return null;
  const W = p.width;
  const y = (cell / W) | 0;
  const x = cell % W;
  for (const v of [FILLED, EMPTY]) {
    const g = grid.slice();
    g[cell] = v;
    const dr = new Uint8Array(p.height);
    const dc = new Uint8Array(W);
    dr[y] = 1;
    dc[x] = 1;
    const res = dfs(p, g, st, dr, dc);
    if (res) return res;
    if (st.out) return null;
  }
  return null;
}

function solvePuzzle(p, st) {
  const grid = new Int8Array(p.width * p.height);
  let r = propagate(p, grid, st);
  if (r.status === 'solved') return { grid, solved: true };
  if (r.status !== 'stuck') return { grid, solved: false };
  r = probe(p, grid, st);
  if (r.status === 'solved') return { grid, solved: true };
  if (r.status !== 'stuck') return { grid, solved: false };
  if (st.out) return { grid, solved: false };
  const cleanR = new Uint8Array(p.height);
  const cleanC = new Uint8Array(p.width);
  const sol = dfs(p, grid, st, cleanR, cleanC);
  if (sol) return { grid: sol, solved: true };
  return { grid, solved: false };
}

// ---------- driver ----------

const ids = readdirSync(INPUT).sort();
const total = ids.length;
const st = { work: 0, cap: 0, out: false, nodes: 0, maxNodes: 0 };
for (let i = 0; i < total; i++) {
  const id = ids[i];
  const puzzle = readPuzzle(readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8'));
  const remaining = total - i;
  const allowance = Math.floor((GLOBAL_WORK - st.work) / remaining);
  st.cap = st.work + Math.max(allowance, 1000);
  st.maxNodes = Math.floor(GLOBAL_NODES / remaining) + 500;
  st.nodes = 0;
  st.out = false;
  const { grid } = solvePuzzle(puzzle, st);
  st.out = false;
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), gridText(puzzle, grid));
}
