// Rubik's Cube solver: Herbert Kociemba's two-phase algorithm, implemented
// from the algorithm's published description for this entry.
//
// Phase 1 drives the cube into the subgroup G1 (all corners and edges
// oriented, middle-slice edges in the slice) with a depth-first search
// guided by pair pruning tables (slice x twist, slice x flip). Phase 2
// finishes inside G1 with a second depth-first search guided by pair
// pruning tables (corner-permutation x middle-permutation, edge-permutation
// x middle-permutation) plus corner parity. The search tries total lengths
// from short to long, so the first solution found for the shortest length
// that succeeds is near-optimal.
//
// Deterministic by construction: the search is budgeted by node count only.
// No clock, no randomness, no network, no environment reads except the
// input/output directories. Node 22, standard library only.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------------------------------------------------------------------------
// The cube model: six quarter turns, in the kit's cubie convention.
// A move is face * 3 + power (power 0 = quarter turn, 1 = half, 2 = reverse).
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR,
// DF, DL, DB, FR, FL, BL, BR. Multiplying cubes follows the kit: the
// product a*b sends each cubie where b sends it, then where a sends that.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
const MOVE_NAMES = ['U', 'U2', "U'", 'R', 'R2', "R'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];
// The ten moves that stay inside G1: quarter turns of U and D, half turns.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const INV = [2, 1, 0, 5, 4, 3, 8, 7, 6, 11, 10, 9, 14, 13, 12, 17, 16, 15];

const ID_CUBE = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };

function mul(a, b) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { const f = b.cp[i]; cp[i] = a.cp[f]; co[i] = (a.co[f] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = b.ep[i]; ep[i] = a.ep[f]; eo[i] = (a.eo[f] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}

// The 18 move cubes.
const MOVES = [];
for (let f = 0; f < 6; f++) {
  for (let p = 0; p < 3; p++) {
    let m = ID_CUBE;
    for (let k = 0; k <= p; k++) m = mul(m, BASIC[f]);
    MOVES.push(m);
  }
}

// Facelet positions (Kociemba order: U, R, F, D, L, B, nine each).
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Facelet string -> cubie cube. A corner's orientation is the index of the
// facelet holding its U/D colour; an edge is oriented when its first colour
// sits on its first facelet.
function fromFacelets(s) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELET[i];
    const a = s[fl[0]]; const b = s[fl[1]]; const c = s[fl[2]];
    let v = -1;
    for (let j = 0; j < 8; j++) {
      const cc = CORNER_COLOR[j];
      if ((cc[0] === a || cc[0] === b || cc[0] === c) && (cc[1] === a || cc[1] === b || cc[1] === c) && (cc[2] === a || cc[2] === b || cc[2] === c)) { v = j; break; }
    }
    cp[i] = v;
    const ud = CORNER_COLOR[v][0];
    co[i] = (s[fl[0]] === ud) ? 0 : (s[fl[1]] === ud) ? 1 : 2;
  }
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELET[i];
    const a = s[fl[0]]; const b = s[fl[1]];
    let v = -1;
    for (let j = 0; j < 12; j++) {
      const ec = EDGE_COLOR[j];
      if ((ec[0] === a && ec[1] === b) || (ec[0] === b && ec[1] === a)) { v = j; break; }
    }
    ep[i] = v;
    eo[i] = (s[fl[0]] === EDGE_COLOR[v][0]) ? 0 : 1;
  }
  return { cp, co, ep, eo };
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Coordinates. Twist (3^7 = 2187) and flip (2^11 = 2048) encode orientations;
// slice (C(12,4) = 495) encodes which positions hold the four middle-slice
// edges; cp6 / ep6 (8P6 = 20160 each) encode where six corners / six UD
// edges sit; mp4 (4! = 24) encodes the middle edges' order in the slice;
// parity is the corner permutation's parity.
const POW3 = [1, 3, 9, 27, 81, 243, 729];

function binom(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
function permCount(n, k) { let r = 1; for (let i = 0; i < k; i++) r *= (n - i); return r; }

// Rank of an ordered choice of k distinct values out of n.
function permRank(pos, n, k) {
  let r = 0;
  const used = new Array(n).fill(false);
  for (let i = 0; i < k; i++) {
    let c = 0;
    for (let v = 0; v < pos[i]; v++) if (!used[v]) c++;
    r += c * permCount(n - 1 - i, k - 1 - i);
    used[pos[i]] = true;
  }
  return r;
}
function permUnrank(r, n, k) {
  const pos = new Array(k);
  const used = new Array(n).fill(false);
  for (let i = 0; i < k; i++) {
    const block = permCount(n - 1 - i, k - 1 - i);
    const c = Math.floor(r / block);
    r -= c * block;
    let v = -1; let cnt = -1;
    for (let u = 0; u < n; u++) if (!used[u]) { cnt++; if (cnt === c) { v = u; break; } }
    pos[i] = v; used[v] = true;
  }
  return pos;
}

function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t += co[i] * POW3[6 - i]; return t; }
function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f += eo[i] * (1 << (10 - i)); return f; }
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  let idx = 0;
  for (let j = 0; j < 4; j++) idx += binom(11 - pos[3 - j], j + 1);
  return idx;
}
function sliceUnrank(idx) {
  const q = [0, 0, 0, 0];
  let rem = idx;
  for (let j = 3; j >= 0; j--) {
    let qq = j;
    while (binom(qq + 1, j + 1) <= rem) qq++;
    q[j] = qq; rem -= binom(qq, j + 1);
  }
  const pos = [0, 0, 0, 0];
  for (let j = 0; j < 4; j++) pos[3 - j] = 11 - q[j];
  return pos;
}
function cp6Of(cp) {
  const pos = [0, 0, 0, 0, 0, 0];
  for (let p = 0; p < 8; p++) if (cp[p] < 6) pos[cp[p]] = p;
  return permRank(pos, 8, 6);
}
function ep6Of(ep) {
  const pos = [0, 0, 0, 0, 0, 0];
  for (let p = 0; p < 8; p++) if (ep[p] < 6) pos[ep[p]] = p;
  return permRank(pos, 8, 6);
}
function mp4Of(ep) {
  const a = [0, 0, 0, 0];
  for (let j = 0; j < 4; j++) a[ep[8 + j] - 8] = j;
  return permRank(a, 4, 4);
}
// Positions of the four U corners / four D corners among the eight spots.
function cp4Of(cp) {
  const pos = [0, 0, 0, 0];
  for (let p = 0; p < 8; p++) if (cp[p] < 4) pos[cp[p]] = p;
  return permRank(pos, 8, 4);
}
function cp4bOf(cp) {
  const pos = [0, 0, 0, 0];
  for (let p = 0; p < 8; p++) if (cp[p] >= 4) pos[cp[p] - 4] = p;
  return permRank(pos, 8, 4);
}
// Positions of the four U edges / four D edges among the eight UD spots.
function ep4Of(ep) {
  const pos = [0, 0, 0, 0];
  for (let p = 0; p < 8; p++) if (ep[p] < 4) pos[ep[p]] = p;
  return permRank(pos, 8, 4);
}
function ep4bOf(ep) {
  const pos = [0, 0, 0, 0];
  for (let p = 0; p < 8; p++) if (ep[p] >= 4 && ep[p] < 8) pos[ep[p] - 4] = p;
  return permRank(pos, 8, 4);
}
function parityOf(a) {
  let p = 0;
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) if (a[i] > a[j]) p ^= 1;
  return p;
}

// ---------------------------------------------------------------------------
// Coordinate move tables, built by applying each move to a representative
// state of every coordinate value and reading the coordinate back. Because
// every table is derived from the same cube multiplication, all tables
// agree with each other by construction.
function buildCoordMoveTables() {
  const twistMove = new Int32Array(2187 * 18);
  const flipMove = new Int32Array(2048 * 18);
  const sliceMove = new Int32Array(495 * 18);
  const cp6Move = new Int32Array(20160 * 10);
  const ep6Move = new Int32Array(20160 * 10);
  const mp4Move = new Int32Array(24 * 10);
  const parityFlip = new Int8Array(10);

  for (let t = 0; t < 2187; t++) {
    const co = new Array(8); let sum = 0;
    for (let i = 0; i < 7; i++) { co[i] = Math.floor(t / POW3[6 - i]) % 3; sum += co[i]; }
    co[7] = (3 - (sum % 3)) % 3;
    const st = { cp: ID_CUBE.cp.slice(), co, ep: ID_CUBE.ep.slice(), eo: ID_CUBE.eo.slice() };
    for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = twistOf(mul(st, MOVES[m]).co);
  }
  for (let f = 0; f < 2048; f++) {
    const eo = new Array(12); let sum = 0;
    for (let i = 0; i < 11; i++) { eo[i] = (f >> (10 - i)) & 1; sum += eo[i]; }
    eo[11] = sum % 2;
    const st = { cp: ID_CUBE.cp.slice(), co: ID_CUBE.co.slice(), ep: ID_CUBE.ep.slice(), eo };
    for (let m = 0; m < 18; m++) flipMove[f * 18 + m] = flipOf(mul(st, MOVES[m]).eo);
  }
  for (let s = 0; s < 495; s++) {
    const pos = sliceUnrank(s);
    const ep = new Array(12); let mid = 0; let ud = 0;
    const inSlice = new Array(12).fill(false);
    for (const p of pos) inSlice[p] = true;
    for (let i = 0; i < 12; i++) ep[i] = inSlice[i] ? 8 + (mid++) : (ud++);
    const st = { cp: ID_CUBE.cp.slice(), co: ID_CUBE.co.slice(), ep, eo: ID_CUBE.eo.slice() };
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = sliceOf(mul(st, MOVES[m]).ep);
  }
  for (let v = 0; v < 20160; v++) {
    const pos = permUnrank(v, 8, 6);
    const cp = new Array(8); const used = new Array(8).fill(false);
    for (let c = 0; c < 6; c++) { cp[pos[c]] = c; used[pos[c]] = true; }
    let rest = 6;
    for (let p = 0; p < 8; p++) if (!used[p]) cp[p] = rest++;
    const st = { cp, co: ID_CUBE.co.slice(), ep: ID_CUBE.ep.slice(), eo: ID_CUBE.eo.slice() };
    for (let j = 0; j < 10; j++) cp6Move[v * 10 + j] = cp6Of(mul(st, MOVES[P2_MOVES[j]]).cp);
  }
  for (let v = 0; v < 20160; v++) {
    const pos = permUnrank(v, 8, 6);
    const ep = new Array(12); const used = new Array(12).fill(false);
    for (let e = 0; e < 6; e++) { ep[pos[e]] = e; used[pos[e]] = true; }
    let rest = 6;
    for (let p = 0; p < 12; p++) if (!used[p]) ep[p] = rest++;
    const st = { cp: ID_CUBE.cp.slice(), co: ID_CUBE.co.slice(), ep, eo: ID_CUBE.eo.slice() };
    for (let j = 0; j < 10; j++) ep6Move[v * 10 + j] = ep6Of(mul(st, MOVES[P2_MOVES[j]]).ep);
  }
  for (let v = 0; v < 24; v++) {
    const a = permUnrank(v, 4, 4);
    const ep = ID_CUBE.ep.slice();
    for (let e = 0; e < 4; e++) ep[8 + a[e]] = 8 + e;
    const st = { cp: ID_CUBE.cp.slice(), co: ID_CUBE.co.slice(), ep, eo: ID_CUBE.eo.slice() };
    for (let j = 0; j < 10; j++) mp4Move[v * 10 + j] = mp4Of(mul(st, MOVES[P2_MOVES[j]]).ep);
  }
  for (let j = 0; j < 10; j++) {
    const after = mul(ID_CUBE, MOVES[P2_MOVES[j]]);
    parityFlip[j] = parityOf(after.cp);
  }
  // Joint corner/edge tables for phase 2: positions of the four U corners
  // with the four U edges, and the same for the D side. Solving corners and
  // edges together costs more than solving either alone, so these joint
  // distances tighten the phase-2 bound where the pair tables are loose.
  const cp4Move = new Int32Array(1680 * 10);
  const ep4Move = new Int32Array(1680 * 10);
  const cp4bMove = new Int32Array(1680 * 10);
  const ep4bMove = new Int32Array(1680 * 10);
  for (let v = 0; v < 1680; v++) {
    const pos = permUnrank(v, 8, 4);
    const cp = new Array(8); const used = new Array(8).fill(false);
    for (let c = 0; c < 4; c++) { cp[pos[c]] = c; used[pos[c]] = true; }
    let rest = 4;
    for (let p = 0; p < 8; p++) if (!used[p]) cp[p] = rest++;
    const st = { cp, co: ID_CUBE.co.slice(), ep: ID_CUBE.ep.slice(), eo: ID_CUBE.eo.slice() };
    for (let j = 0; j < 10; j++) cp4Move[v * 10 + j] = cp4Of(mul(st, MOVES[P2_MOVES[j]]).cp);
  }
  for (let v = 0; v < 1680; v++) {
    const pos = permUnrank(v, 8, 4);
    const ep = new Array(12); const used = new Array(12).fill(false);
    for (let e = 0; e < 4; e++) { ep[pos[e]] = e; used[pos[e]] = true; }
    let rest = 4;
    for (let p = 0; p < 12; p++) if (!used[p]) ep[p] = rest++;
    const st = { cp: ID_CUBE.cp.slice(), co: ID_CUBE.co.slice(), ep, eo: ID_CUBE.eo.slice() };
    for (let j = 0; j < 10; j++) ep4Move[v * 10 + j] = ep4Of(mul(st, MOVES[P2_MOVES[j]]).ep);
  }
  for (let v = 0; v < 1680; v++) {
    const pos = permUnrank(v, 8, 4);
    const cp = new Array(8); const used = new Array(8).fill(false);
    for (let c = 0; c < 4; c++) { cp[pos[c]] = 4 + c; used[pos[c]] = true; }
    let rest = 0;
    for (let p = 0; p < 8; p++) if (!used[p]) cp[p] = rest++;
    const st = { cp, co: ID_CUBE.co.slice(), ep: ID_CUBE.ep.slice(), eo: ID_CUBE.eo.slice() };
    for (let j = 0; j < 10; j++) cp4bMove[v * 10 + j] = cp4bOf(mul(st, MOVES[P2_MOVES[j]]).cp);
  }
  for (let v = 0; v < 1680; v++) {
    const pos = permUnrank(v, 8, 4);
    const ep = new Array(12); const used = new Array(12).fill(false);
    for (let e = 0; e < 4; e++) { ep[pos[e]] = 4 + e; used[pos[e]] = true; }
    let restU = 0; let restS = 8;
    for (let p = 0; p < 12; p++) if (!used[p]) ep[p] = p < 8 ? restU++ : restS++;
    const st = { cp: ID_CUBE.cp.slice(), co: ID_CUBE.co.slice(), ep, eo: ID_CUBE.eo.slice() };
    for (let j = 0; j < 10; j++) ep4bMove[v * 10 + j] = ep4bOf(mul(st, MOVES[P2_MOVES[j]]).ep);
  }
  return { twistMove, flipMove, sliceMove, cp6Move, ep6Move, mp4Move, parityFlip, cp4Move, ep4Move, cp4bMove, ep4bMove };
}

// ---------------------------------------------------------------------------
// Pruning tables by breadth-first search. A single-coordinate table holds
// the exact distance to solve that coordinate alone; a pair table holds the
// exact distance to solve both coordinates jointly, which dominates the
// singles. Every table is a valid lower bound on the moves still needed.
function bfsSingle(move, nStates, nMoves) {
  const dist = new Int8Array(nStates).fill(-1);
  const q = new Int32Array(nStates);
  let head = 0; let tail = 0;
  dist[0] = 0; q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const d = dist[s];
    for (let m = 0; m < nMoves; m++) {
      const ns = move[s * nMoves + m];
      if (dist[ns] < 0) { dist[ns] = d + 1; q[tail++] = ns; }
    }
  }
  return dist;
}
function bfsPair(moveA, nA, moveB, nB, nMoves, start) {
  const total = nA * nB;
  const dist = new Int8Array(total).fill(-1);
  const q = new Int32Array(total);
  let head = 0; let tail = 0;
  const s0 = start === undefined ? 0 : start;
  dist[s0] = 0; q[tail++] = s0;
  while (head < tail) {
    const s = q[head++];
    const d = dist[s];
    const a = (s / nB) | 0; const b = s - a * nB;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[a * nMoves + m] * nB + moveB[b * nMoves + m];
      if (dist[ns] < 0) { dist[ns] = d + 1; q[tail++] = ns; }
    }
  }
  return dist;
}

const T = buildCoordMoveTables();
const SLICE_TWIST = bfsPair(T.sliceMove, 495, T.twistMove, 2187, 18);
const SLICE_FLIP = bfsPair(T.sliceMove, 495, T.flipMove, 2048, 18);
const TWIST_FLIP = bfsPair(T.twistMove, 2187, T.flipMove, 2048, 18);
const CP6_MP4 = bfsPair(T.cp6Move, 20160, T.mp4Move, 24, 10);
const EP6_MP4 = bfsPair(T.ep6Move, 20160, T.mp4Move, 24, 10);
const CP4_EP4 = bfsPair(T.cp4Move, 1680, T.ep4Move, 1680, 10);
// The D-side coordinates rank the solved positions (4,5,6,7) as 984, not 0,
// so this table's search starts from the solved pair, not from index 0.
const D4_SOLVED = permRank([4, 5, 6, 7], 8, 4);
const CP4B_EP4B = bfsPair(T.cp4bMove, 1680, T.ep4bMove, 1680, 10, D4_SOLVED * 1680 + D4_SOLVED);

// ---------------------------------------------------------------------------
// Search. Budgets are node counts, never wall time, so two runs agree.
// Phase 1 works on coordinates only (twist, flip, slice) -- no cube state is
// carried down the recursion, which keeps each node to a few table lookups.
// At a G1 node the full state is rebuilt by replaying the path from the root
// cube, and phase 2 works on coordinates only as well.
// One phase-2 attempt may spend at most this many nodes, so a single
// unpromising G1 state cannot eat the whole search.
const P2_NODE_CAP = 100000;

let nodes = 0;
let nodeLimit = 0;
let aborted = false;
let p2abort = false;
let p2start = 0;
let foundMoves = null;
let rootCube = null;
const p1path = [];
const p2path = [];

function stateAfter(path) {
  let st = rootCube;
  for (const m of path) st = mul(st, MOVES[m]);
  return st;
}
function prune1(tw, fl, sl) {
  return Math.max(SLICE_TWIST[sl * 2187 + tw], SLICE_FLIP[sl * 2048 + fl], TWIST_FLIP[tw * 2048 + fl]);
}

// Phase 2: finish inside G1. Goal is (cp6, ep6, mp4, parity) all zero; the
// joint corner/edge tables bound the same state from two more angles.
function dfs2(c6, e6, m4, c4, e4, c4b, e4b, par, depth, maxDepth, lastFace, lastLastFace) {
  if (aborted || p2abort) return false;
  nodes++;
  if (nodes > nodeLimit) { aborted = true; return false; }
  if (nodes - p2start > P2_NODE_CAP) { p2abort = true; return false; }
  const pr = Math.max(CP6_MP4[c6 * 24 + m4], EP6_MP4[e6 * 24 + m4], CP4_EP4[c4 * 1680 + e4], CP4B_EP4B[c4b * 1680 + e4b], par);
  if (pr === 0) return true;
  if (depth === maxDepth) return false;
  if (pr > maxDepth - depth) return false;
  for (let j = 0; j < 10; j++) {
    const m = P2_MOVES[j];
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (f === ((lastFace + 3) % 6) && f === lastLastFace) continue;
    p2path.push(m);
    if (dfs2(T.cp6Move[c6 * 10 + j], T.ep6Move[e6 * 10 + j], T.mp4Move[m4 * 10 + j], T.cp4Move[c4 * 10 + j], T.ep4Move[e4 * 10 + j], T.cp4bMove[c4b * 10 + j], T.ep4bMove[e4b * 10 + j], par ^ T.parityFlip[j], depth + 1, maxDepth, f, lastFace)) return true;
    p2path.pop();
  }
  return false;
}

// Phase 1: reach G1. Phase 2 is tried only at the frontier (depth equal to
// this iteration's phase-1 limit): a G1 state found shallower was already
// tried in an earlier iteration with at least as much depth left for phase 2,
// so retrying it would only repeat the same attempt.
function dfs1(tw, fl, sl, depth, maxDepth, totalLimit, lastFace, lastLastFace) {
  if (aborted) return false;
  nodes++;
  if (nodes > nodeLimit) { aborted = true; return false; }
  const pr1 = prune1(tw, fl, sl);
  if (pr1 > maxDepth - depth) return false;
  if (pr1 === 0 && depth === maxDepth) {
    const g = stateAfter(p1path);
    p2path.length = 0;
    p2abort = false; p2start = nodes;
    if (dfs2(cp6Of(g.cp), ep6Of(g.ep), mp4Of(g.ep), cp4Of(g.cp), ep4Of(g.ep), cp4bOf(g.cp), ep4bOf(g.ep), parityOf(g.cp), 0, totalLimit - depth, lastFace, lastLastFace)) {
      foundMoves = p1path.concat(p2path);
      return true;
    }
  }
  if (depth === maxDepth) return false;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (f === ((lastFace + 3) % 6) && f === lastLastFace) continue;
    p1path.push(m);
    if (dfs1(T.twistMove[tw * 18 + m], T.flipMove[fl * 18 + m], T.sliceMove[sl * 18 + m], depth + 1, maxDepth, totalLimit, f, lastFace)) return true;
    p1path.pop();
  }
  return false;
}

function searchTotal(cube, totalLimit, budget) {
  nodes = 0; nodeLimit = budget; aborted = false; foundMoves = null;
  rootCube = cube;
  p1path.length = 0;
  const tw = twistOf(cube.co); const fl = flipOf(cube.eo); const sl = sliceOf(cube.ep);
  const rootPrune = prune1(tw, fl, sl);
  // Phase-1 depth iterates upward from its lower bound (tight IDA* limit, so
  // the pruning bites); phase 2 gets whatever depth the total allows.
  // Phase-1 depth beyond totalLimit - 4 leaves too little for phase 2.
  for (let d1 = rootPrune; d1 <= totalLimit - 4; d1++) {
    if (aborted) break;
    if (dfs1(tw, fl, sl, 0, d1, totalLimit, -1, -1)) return foundMoves.slice();
  }
  return null;
}

function solveCube(cube) {
  // Shortest total length first: the first length that yields a solution is
  // the best this budget can certify. Length 19 is a cheap lottery ticket
  // (it landed on two practice cubes early in the search); length 21 is the
  // safety net and gets a real budget because hard cubes need it.
  const tries = [[19, 6000000], [20, 12000000], [21, 4000000]];
  for (const [L, budget] of tries) {
    const s = searchTotal(cube, L, budget);
    if (s) return s;
  }
  return searchTotal(cube, 22, 4000000);
}


// ---------------------------------------------------------------------------
// Main: read every instance, solve it, write its solution.
const ids = readdirSync(INPUT_DIR).sort();
for (const id of ids) {
  const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  const moves = solveCube(cube);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves ? moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n' : '\n');
}
