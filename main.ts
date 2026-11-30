// Rubik's Cube solver — make.fun bounty entry (round 6, fresh build).
// Kociemba two-phase search with pair-combined pruning tables, six variants
// (3 axes x cube/inverse), node-budgeted. See README.md for methodology and
// measured results.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
// cube.mjs — cubie model for the 3x3x3, written fresh in-session.
// Conventions match the kit's cube model (cube.mjs, Kociemba order):
// faces U,R,F,D,L,B; corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB (0..7);
// edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR (0..11).
// A move is face*3+power (power 0 = quarter turn, 1 = half, 2 = counter-quarter).
// Multiply convention: applying move m to cube c gives c*m, i.e.
//   newCp[to] = c.cp[m.cp[to]]; newCo[to] = (c.co[m.cp[to]] + m.co[to]) % 3
// (same as the kit's Cube.cornerMultiply/edgeMultiply), so move strings
// produced here replay identically under the kit's checker.

const FACES = 'URFDLB';

// The six face turns as cubie permutations and orientation changes.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** A cube: cp/co (8 corners), ep/eo (12 edges). Plain arrays, mutated in place by apply(). */
function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

/** Apply one BASIC face turn (quarter turn) in place. */
function turnBasic(c, face) {
  const m = BASIC[face];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = c.cp[from]; co[to] = (c.co[from] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = c.ep[from]; eo[to] = (c.eo[from] + m.eo[to]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}

/** Apply move number m (face*3+power) in place. */
function turn(c, m) {
  const face = (m / 3) | 0;
  const reps = (m % 3) + 1;
  for (let k = 0; k < reps; k++) turnBasic(c, face);
  return c;
}

function applyMoves(c, moves) {
  for (const m of moves) turn(c, m);
  return c;
}

// --- allocation-free replay (hot path: called at every phase-1 solution) --
// Scratch arrays reused across calls; no allocation per move or per replay.
const S_CP = new Array(8), S_CO = new Array(8), S_EP = new Array(12), S_EO = new Array(12);
function turnScratch(c, m) {
  const face = (m / 3) | 0, reps = (m % 3) + 1;
  for (let k = 0; k < reps; k++) {
    const B = BASIC[face];
    for (let to = 0; to < 8; to++) { const from = B.cp[to]; S_CP[to] = c.cp[from]; S_CO[to] = (c.co[from] + B.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const from = B.ep[to]; S_EP[to] = c.ep[from]; S_EO[to] = (c.eo[from] + B.eo[to]) % 2; }
    for (let i = 0; i < 8; i++) { c.cp[i] = S_CP[i]; c.co[i] = S_CO[i]; }
    for (let i = 0; i < 12; i++) { c.ep[i] = S_EP[i]; c.eo[i] = S_EO[i]; }
  }
}
/**
 * Apply the first `count` entries of `moves` to a copy of `src`, writing
 * into `scratch` (a cube object whose arrays are reused). Returns scratch.
 * No allocation.
 */
function replayInto(src, moves, count, scratch) {
  for (let i = 0; i < 8; i++) { scratch.cp[i] = src.cp[i]; scratch.co[i] = src.co[i]; }
  for (let i = 0; i < 12; i++) { scratch.ep[i] = src.ep[i]; scratch.eo[i] = src.eo[i]; }
  for (let k = 0; k < count; k++) turnScratch(scratch, moves[k]);
  return scratch;
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

/** Parse a 54-letter facelet string, or null when it names no cube. */
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

function parseMoves(text) {
  const out = [];
  for (const tok of String(text).split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

/** Inverse of a move list: reverse order, invert each power. */
function invertMoves(moves) {
  return moves.map((m) => (m % 3) === 1 ? m : m + (m % 3 === 0 ? 2 : -2)).reverse();
}

/** Inverse cube: the cube that undoes c. */
function invertCube(c) {
  const out = solvedCube();
  for (let i = 0; i < 8; i++) {
    out.cp[c.cp[i]] = i;
    out.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    out.ep[c.ep[i]] = i;
    out.eo[c.ep[i]] = c.eo[i];
  }
  return out;
}

// --- Whole-cube rotations (for the 3 axis variants) -----------------------
// A facelet (face f, position k 0..8) sits at a 3D point on the cube
// surface; a rotation moves the point and the face normal together.
// Facelet coordinates (x right=R, y up=U, z out=F), derived from the
// kit's net and corner triples (URF = U9/R1/F3, UFL = U7/F1/L3, ...):
//   U: x = col-1, z = row-1        (row 0 is the B side)
//   R: y = 1-row, z = 1-col
//   F: x = col-1, y = 1-row
//   D: x = col-1, z = 1-row        (row 0 is the F side)
//   L: z = col-1, y = 1-row
//   B: x = 1-col, y = 1-row
function faceletPos(f, k) {
  const row = (k / 3) | 0, col = k % 3;
  switch (f) {
    case 0: return [col - 1, 1, row - 1];       // U
    case 1: return [1, 1 - row, 1 - col];      // R
    case 2: return [col - 1, 1 - row, 1];      // F
    case 3: return [col - 1, -1, 1 - row];     // D
    case 4: return [-1, 1 - row, col - 1];     // L
    default: return [1 - col, 1 - row, -1];    // B
  }
}
function faceNormal(f) {
  return [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]][f];
}
// key "x,y,z,face" -> facelet index, for the inverse lookup.
const POS_KEY = (() => {
  const m = new Map();
  for (let f = 0; f < 6; f++) for (let k = 0; k < 9; k++) {
    const p = faceletPos(f, k);
    m.set(p[0] + ',' + p[1] + ',' + p[2] + ',' + f, f * 9 + k);
  }
  return m;
})();

/** Rotate a facelet string by a 3D rotation R: [x,y,z] -> R([x,y,z]).
 * A facelet moves to its rotated position AND its colour is renamed by
 * the same rotation (the facelet string fixes the centres, so a bare
 * position move would put the wrong colour on every centre). */
function rotateFacelets(s, R) {
  const out = new Array(54);
  // Colour rename: old face f is now called the face whose normal is R(normal(f)).
  const rename = new Array(6);
  for (let f = 0; f < 6; f++) {
    const rn = R(faceNormal(f));
    rename[f] = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]]
      .findIndex((v) => v[0] === rn[0] && v[1] === rn[1] && v[2] === rn[2]);
  }
  for (let f = 0; f < 6; f++) {
    const nf = rename[f];
    for (let k = 0; k < 9; k++) {
      const rp = R(faceletPos(f, k));
      const idx = POS_KEY.get(rp[0] + ',' + rp[1] + ',' + rp[2] + ',' + nf);
      out[idx] = FACES[rename[FACES.indexOf(s[f * 9 + k])]];
    }
  }
  return out.join('');
}

// The three axis rotations (as [x,y,z] maps), and their inverses.
//   ROT_F: R->U, U->L, L->D, D->R (rotate about F): (x,y,z)->(-y,x,z)
//   ROT_R: F->U, U->B, B->D, D->F (rotate about R): (x,y,z)->(x,z,-y)
const ROT_ID = ([x, y, z]) => [x, y, z];
const ROT_F = ([x, y, z]) => [-y, x, z];
const ROT_F_INV = ([x, y, z]) => [y, -x, z];
const ROT_R = ([x, y, z]) => [x, z, -y];
const ROT_R_INV = ([x, y, z]) => [x, -z, y];

/** Relabel a cube by a whole-cube rotation R (facelet-level, exact). */
function relabelCube(c, R) {
  return fromFacelets(rotateFacelets(toFacelets(c), R));
}

/**
 * Map a move in the rotated frame back to the original frame.
 * `Rinv` is the inverse rotation; a move on new face f is a move on old
 * face Rinv(f), same power (rotations preserve clockwise-ness).
 */
function unmapMove(m, Rinv) {
  const f = (m / 3) | 0;
  const n = faceNormal(f);
  const rn = Rinv(n);
  const of = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]]
    .findIndex((v) => v[0] === rn[0] && v[1] === rn[1] && v[2] === rn[2]);
  return of * 3 + (m % 3);
}

// tables.mjs — Kociemba coordinates, move tables and PAIR-COMBINED
// pruning tables (the round-6 angle: stronger heuristics than the single
// coordinate tables, so the same node budget enumerates more phase-1
// states and reaches shorter solutions).
//
// Phase-1 coordinates (relative to the U/D axis):
//   twist: corner orientation, 3^7 = 2187
//   flip:  edge orientation, 2^11 = 2048
//   slice: positions of the 4 UD-slice edges among the 12 edge slots, C(12,4) = 495
// Phase-2 coordinates (inside G1: oriented, slice edges in the slice):
//   cperm: corner permutation, 8! = 40320
//   eperm: permutation of the 8 UD edges, 8! = 40320
//   sperm: permutation of the 4 slice edges inside the slice, 4! = 24
//
// Pruning tables (BFS distances, Int8):
//   TF[twist][flip], FS[flip][slice], TS[twist][slice]  (phase 1)
//   CS[cperm][sperm], ES[eperm][sperm]                  (phase 2)
// h1 = max(TF, FS, TS); h2 = max(CS, ES). Each pair table dominates the
// single tables it is built from, so no single tables are needed.


const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495;
const N_CPERM = 40320, N_EPERM = 40320, N_SPERM = 24;
// Phase-2 moves: U,U2,U',D,D2,D',R2,L2,F2,B2 (quarter turns of U/D only).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// --- coordinate encode/decode (from a cubie state) -----------------------
function encodeTwist(c) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + c.co[i];
  return t;
}
function decodeTwist(t, co) {
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
}
function encodeFlip(c) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + c.eo[i];
  return f;
}
function decodeFlip(f, eo) {
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = f % 2; s += eo[i]; f = (f / 2) | 0; }
  eo[11] = s % 2;
}
// Combination rank: which 4 of the 12 edge slots hold a slice edge (ep 8..11).
// The raw colex rank gives the solved state 494, so the coordinate is
// 494 - rawRank, making the solved state 0 (as the BFS assumes).
const C12_4 = (() => {
  // C[n][k] table.
  const C = Array.from({ length: 13 }, () => new Array(5).fill(0));
  for (let n = 0; n <= 12; n++) { C[n][0] = 1; for (let k = 1; k <= Math.min(n, 4); k++) C[n][k] = C[n - 1][k - 1] + C[n - 1][k]; }
  return C;
})();
function rawSliceRank(c) {
  let s = 0, k = 4;
  for (let i = 11; i >= 0; i--) {
    if (c.ep[i] >= 8) { s += C12_4[i][k]; k--; }
  }
  return s;
}
function encodeSlice(c) {
  return 494 - rawSliceRank(c);
}
function decodeSlice(s, ep) {
  // Unrank 494 - s with the raw ranking.
  let r = 494 - s;
  // Place slice edges (8,9,10,11) at the ranked positions, other edges fill the rest in order.
  const slots = new Array(12).fill(-1);
  let k = 4;
  for (let i = 11; i >= 0; i--) {
    if (r >= C12_4[i][k]) { r -= C12_4[i][k]; slots[i] = 8 + (4 - k); k--; }
  }
  let nxt = 0;
  for (let i = 0; i < 12; i++) if (slots[i] === -1) slots[i] = nxt++;
  for (let i = 0; i < 12; i++) ep[i] = slots[i];
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function encodePerm8(p) {
  let idx = 0;
  for (let i = 0; i < 8; i++) {
    let cnt = 0;
    for (let j = i + 1; j < 8; j++) if (p[j] < p[i]) cnt++;
    idx += cnt * FACT[7 - i];
  }
  return idx;
}
function decodePerm8(idx, p) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    p[i] = avail.splice(q, 1)[0];
  }
}
function encodeSperm(p4) {
  // p4: the 4 slice-edge values (8..11) in slots 8..11, mapped to 0..3.
  let idx = 0;
  for (let i = 0; i < 4; i++) {
    let cnt = 0;
    for (let j = i + 1; j < 4; j++) if (p4[j] < p4[i]) cnt++;
    idx += cnt * FACT[3 - i];
  }
  return idx;
}
function decodeSperm(idx, p4) {
  const avail = [0, 1, 2, 3];
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    p4[i] = avail.splice(q, 1)[0];
  }
}
function encodeCperm(c) { return encodePerm8(c.cp); }
function encodeEperm(c) { return encodePerm8(c.ep.slice(0, 8)); }
function encodeSpermOf(c) { return encodeSperm(c.ep.slice(8, 12).map((v) => v - 8)); }

// --- move tables ---------------------------------------------------------
function buildMoveTables() {
  const t0 = Date.now();
  const twistMove = new Uint16Array(N_TWIST * 18);
  const flipMove = new Uint16Array(N_FLIP * 18);
  const sliceMove = new Uint16Array(N_SLICE * 18);
  const cpermMove = new Uint16Array(N_CPERM * 10);
  const epermMove = new Uint16Array(N_EPERM * 10);
  const spermMove = new Uint8Array(N_SPERM * 10);
  const co = new Array(8), eo = new Array(12), ep = new Array(12), p8 = new Array(8), p4 = new Array(4);

  for (let t = 0; t < N_TWIST; t++) {
    decodeTwist(t, co);
    for (let m = 0; m < 18; m++) {
      const c = solvedCube(); c.co = co.slice();
      turn(c, m);
      twistMove[t * 18 + m] = encodeTwist(c);
    }
  }
  for (let f = 0; f < N_FLIP; f++) {
    decodeFlip(f, eo);
    for (let m = 0; m < 18; m++) {
      const c = solvedCube(); c.eo = eo.slice();
      turn(c, m);
      flipMove[f * 18 + m] = encodeFlip(c);
    }
  }
  for (let s = 0; s < N_SLICE; s++) {
    decodeSlice(s, ep);
    for (let m = 0; m < 18; m++) {
      const c = solvedCube(); c.ep = ep.slice();
      turn(c, m);
      sliceMove[s * 18 + m] = encodeSlice(c);
    }
  }
  for (let ci = 0; ci < N_CPERM; ci++) {
    decodePerm8(ci, p8);
    for (let j = 0; j < 10; j++) {
      const c = solvedCube(); c.cp = p8.slice();
      turn(c, P2_MOVES[j]);
      cpermMove[ci * 10 + j] = encodeCperm(c);
    }
  }
  for (let ei = 0; ei < N_EPERM; ei++) {
    decodePerm8(ei, p8);
    for (let j = 0; j < 10; j++) {
      const c = solvedCube(); c.ep = p8.concat([8, 9, 10, 11]);
      turn(c, P2_MOVES[j]);
      epermMove[ei * 10 + j] = encodeEperm(c);
    }
  }
  for (let si = 0; si < N_SPERM; si++) {
    decodeSperm(si, p4);
    for (let j = 0; j < 10; j++) {
      const c = solvedCube(); c.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(p4.map((v) => v + 8));
      turn(c, P2_MOVES[j]);
      spermMove[si * 10 + j] = encodeSpermOf(c);
    }
  }
  return { twistMove, flipMove, sliceMove, cpermMove, epermMove, spermMove, ms: Date.now() - t0 };
}

// --- BFS pruning tables --------------------------------------------------
function bfsPair(nA, nB, moveA, moveB, nMoves) {
  const table = new Int8Array(nA * nB).fill(-1);
  table[0] = 0;
  const q = new Int32Array(nA * nB);
  let head = 0, tail = 1;
  q[0] = 0;
  let depth = 0;
  while (head < tail) {
    const levelEnd = tail;
    depth++;
    while (head < levelEnd) {
      const s = q[head++];
      const a = (s / nB) | 0, b = s % nB;
      const baseA = a * nMoves, baseB = b * nMoves;
      for (let m = 0; m < nMoves; m++) {
        const idx = moveA[baseA + m] * nB + moveB[baseB + m];
        if (table[idx] === -1) { table[idx] = depth; q[tail++] = idx; }
      }
    }
    if (depth > 20) break; // safety; real depths are <= ~13
  }
  return table;
}

function getTables(log) {
  const T = buildMoveTables();
  if (log) log(`move tables: ${T.ms}ms`);
  const t0 = Date.now();
  const TF = bfsPair(N_TWIST, N_FLIP, T.twistMove, T.flipMove, 18);
  if (log) log(`TF table: ${Date.now() - t0}ms, max=${maxOf(TF)}, filled=${countFilled(TF)}/${TF.length}`);
  const t1 = Date.now();
  const FS = bfsPair(N_FLIP, N_SLICE, T.flipMove, T.sliceMove, 18);
  if (log) log(`FS table: ${Date.now() - t1}ms, max=${maxOf(FS)}, filled=${countFilled(FS)}/${FS.length}`);
  const t2 = Date.now();
  const TS = bfsPair(N_TWIST, N_SLICE, T.twistMove, T.sliceMove, 18);
  if (log) log(`TS table: ${Date.now() - t2}ms, max=${maxOf(TS)}, filled=${countFilled(TS)}/${TS.length}`);
  const t3 = Date.now();
  const CS = bfsPair(N_CPERM, N_SPERM, T.cpermMove, T.spermMove, 10);
  if (log) log(`CS table: ${Date.now() - t3}ms, max=${maxOf(CS)}, filled=${countFilled(CS)}/${CS.length}`);
  const t4 = Date.now();
  const ES = bfsPair(N_EPERM, N_SPERM, T.epermMove, T.spermMove, 10);
  if (log) log(`ES table: ${Date.now() - t4}ms, max=${maxOf(ES)}, filled=${countFilled(ES)}/${ES.length}`);
  return { ...T, TF, FS, TS, CS, ES, buildMs: Date.now() - t0 + T.ms };
}
function maxOf(a) { let m = 0; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; }
function countFilled(a) { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] >= 0) n++; return n; }

// --- heuristics ----------------------------------------------------------
function h1(T, t, f, s) {
  const a = T.TF[t * N_FLIP + f];
  const b = T.FS[f * N_SLICE + s];
  const c = T.TS[t * N_SLICE + s];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}
function h2(T, c, e, s) {
  const a = T.CS[c * N_SPERM + s];
  const b = T.ES[e * N_SPERM + s];
  return a > b ? a : b;
}

// search.mjs — Kociemba two-phase search over one variant.
// Written fresh in-session. Pair-combined pruning tables (tables.mjs) give
// the heuristic; the search is node-budgeted only (no clock, no randomness).
//
// STRUCTURE (the fix that makes this work — the cubejs/Kociemba shape):
// the outer loop iterates PHASE-1 DEPTH d1 = 0, 1, 2, ... while d1 < bestLen.
// Phase 1 is a DFS to exactly depth d1 (pruned by h1 <= d1-depth); only at
// depth exactly d1, when the state is in G1, is phase 2 tried. For that
// G1 state, phase 2 is tried with d2 from its lower bound upward while
// d1+d2 < bestLen. A solution is found at d1 ~ 10-12 with d2 ~ 7-9 — the
// search never has to explore the tree to the total length (~19), which
// is why iterating on total length (tried first, level costs ~13x per
// level) cannot work. The last phase-1 move must not be a phase-2 move
// (else the same solution is found at d1-1 already) — a dedup.
// Phase 2 is a first-found DFS; the d2 loop around it gives the shortest
// completion for that phase-1 state. Heuristics are inlined in the hot
// loops (no function calls per child); each pair table is checked with
// early exit, so a pruned child costs ~1 lookup instead of 3.
//
// Move pruning (both phases): never the same face twice running; opposite
// faces only in canonical order (U before D, R before L, F before B),
// which drops duplicate paths without dropping any reachable state.


// Opposite face of f (0=U,1=R,2=F,3=D,4=L,5=B).
const OPP = [3, 4, 5, 0, 1, 2];
// Canonical order: in an opposite pair, only the lower-numbered face may
// be followed by the higher one (U->D, R->L, F->B allowed; D->U etc. not).
function moveAllowed(m, lastFace) {
  const f = (m / 3) | 0;
  if (lastFace < 0) return true;
  if (f === lastFace) return false;
  if (f === OPP[lastFace] && f < lastFace) return false;
  return true;
}
// Is move m a phase-2 move (U/D quarter or R/L/F/B half)?
const IN_P2 = new Uint8Array(18);
for (const m of P2_MOVES) IN_P2[m] = 1;

class Search {
  constructor(T) {
    this.T = T;
    this.nodes = 0;
    this.budget = 0;
    this.aborted = false;
    this.bestLen = 99;
    this.bestMoves = null; // moves in the variant frame
    this.p2Calls = 0;
    this.p2Solved = 0;
    this.p1Solutions = 0; // G1 states reached at depth exactly d1
    this.d1Nodes = []; // nodes spent per d1 level
  }

  // --- phase 2: first-found DFS completion of a G1 state -------------------
  // (c, e, s): phase-2 coords. limit: max d2 allowed.
  // Returns move list (variant frame) or null.
  phase2DFS(c, e, s, depth, limit, lastFace, moves) {
    this.nodes++;
    if (this.nodes > this.budget) { this.aborted = true; return null; }
    if (c === 0 && e === 0 && s === 0) return moves;
    if (depth >= limit) return null;
    const T = this.T;
    const remain = limit - depth - 1;
    const CS = T.CS, ES = T.ES, CM = T.cpermMove, EM = T.epermMove, SM = T.spermMove;
    for (let j = 0; j < 10; j++) {
      const m = P2_MOVES[j];
      if (!moveAllowed(m, lastFace)) continue;
      const nc = CM[c * 10 + j];
      const ne = EM[e * 10 + j];
      const ns = SM[s * 10 + j];
      if (CS[nc * N_SPERM + ns] > remain || ES[ne * N_SPERM + ns] > remain) continue;
      moves.push(m);
      const r = this.phase2DFS(nc, ne, ns, depth + 1, limit, (m / 3) | 0, moves);
      if (r !== null) return r;
      moves.pop();
      if (this.aborted) return null;
    }
    return null;
  }

  // Try phase 2 for one G1 state (full cubie state, variant frame) at phase-1
  // depth d1. Tries d2 from its lower bound upward while d1+d2 < bestLen.
  startPhase2(cube, d1, lastFace) {
    this.p1Solutions++;
    const T = this.T;
    const c0 = encodeCperm(cube), e0 = encodeEperm(cube), s0 = encodeSpermOf(cube);
    if (c0 === 0 && e0 === 0 && s0 === 0) {
      if (d1 < this.bestLen) { this.bestLen = d1; this.bestMoves = this.path.slice(0, d1); }
      return;
    }
    const d2min = Math.max(T.CS[c0 * N_SPERM + s0], T.ES[e0 * N_SPERM + s0]);
    for (let d2 = d2min; d1 + d2 < this.bestLen; d2++) {
      this.p2Calls++;
      const r = this.phase2DFS(c0, e0, s0, 0, d2, lastFace, []);
      if (r !== null) {
        this.p2Solved++;
        this.bestLen = d1 + d2;
        // The phase-1 moves are in this.path (set by the caller); store them via a hook.
        this.bestMoves = this.path.slice(0, d1).concat(r);
        return;
      }
      if (this.aborted) return;
    }
  }

  // --- phase 1: DFS to exactly depth d1 ------------------------------------
  // cube0: the scrambled cube in the variant frame (for replay at G1).
  phase1(t, f, s, depth, d1, lastFace, cube0) {
    this.nodes++;
    if (this.nodes > this.budget) { this.aborted = true; return; }
    const T = this.T;
    const togo = d1 - depth;
    if (togo === 0) {
      if (t === 0 && f === 0 && s === 0 && (depth === 0 || !IN_P2[this.path[depth - 1]])) {
        // Allocation-free replay into the scratch cube (reused across calls).
        replayInto(cube0, this.path, depth, this.scratch);
        this.startPhase2(this.scratch, depth, lastFace);
      }
      return;
    }
    if (T.TF[t * N_FLIP + f] > togo || T.FS[f * N_SLICE + s] > togo || T.TS[t * N_SLICE + s] > togo) return;
    const TF = T.TF, FS = T.FS, TS = T.TS, TM = T.twistMove, FM = T.flipMove, SM = T.sliceMove;
    const bt = t * 18, bf = f * 18, bs = s * 18;
    const rem2 = togo - 1;
    for (let m = 0; m < 18; m++) {
      if (!moveAllowed(m, lastFace)) continue;
      const nt = TM[bt + m];
      const nf = FM[bf + m];
      const ns = SM[bs + m];
      if (TF[nt * N_FLIP + nf] > rem2 || FS[nf * N_SLICE + ns] > rem2 || TS[nt * N_SLICE + ns] > rem2) continue;
      this.path[depth] = m;
      this.phase1(nt, nf, ns, depth + 1, d1, (m / 3) | 0, cube0);
      if (this.aborted) return;
    }
  }

  // Solve one variant cube (already in the variant frame) within nodeBudget.
  // maxLen: do not look for solutions longer than this.
  solveVariant(cube0, nodeBudget, maxLen) {
    this.nodes = 0;
    this.budget = nodeBudget;
    this.aborted = false;
    this.bestLen = maxLen + 1;
    this.bestMoves = null;
    this.p2Calls = 0; this.p2Solved = 0; this.p1Solutions = 0; this.d1Nodes = [];
    this.path = new Array(64);
    this.scratch = solvedCube();
    const t0 = encodeTwist(cube0), f0 = encodeFlip(cube0), s0 = encodeSlice(cube0);
    for (let d1 = 0; d1 < this.bestLen && !this.aborted; d1++) {
      const before = this.nodes;
      this.phase1(t0, f0, s0, 0, d1, -1, cube0);
      this.d1Nodes.push({ d1, nodes: this.nodes - before });
    }
    return {
      len: this.bestMoves === null ? null : this.bestLen,
      moves: this.bestMoves,
      nodes: this.nodes,
      aborted: this.aborted,
      d1Nodes: this.d1Nodes,
      p1Solutions: this.p1Solutions,
      p2Calls: this.p2Calls,
      p2Solved: this.p2Solved,
    };
  }
}

// The six variants: 3 axes x {cube, inverse}. Each entry: {rot, rotInv, inv}
// rot/rotInv are the 3D rotations (null for identity).
const VARIANTS = [
  { name: 'rot0', rot: ROT_ID, rotInv: ROT_ID, inv: false },
  { name: 'rot0inv', rot: ROT_ID, rotInv: ROT_ID, inv: true },
  { name: 'rot1', rot: ROT_F, rotInv: ROT_F_INV, inv: false },
  { name: 'rot1inv', rot: ROT_F, rotInv: ROT_F_INV, inv: true },
  { name: 'rot2', rot: ROT_R, rotInv: ROT_R_INV, inv: false },
  { name: 'rot2inv', rot: ROT_R, rotInv: ROT_R_INV, inv: true },
];

/**
 * Solve one scrambled cube (cubie state, original frame).
 * plan: { nodesPerVariant, maxLen }.
 * Returns { moves (original frame, or null), len, perVariant: [...], nodes }.
 * The returned moves are replay-verified on the original cube.
 */
function solveCube(T, cube, plan) {
  const search = new Search(T);
  let best = null; // {len, moves, variant}
  const perVariant = [];
  for (const v of VARIANTS) {
    let vcube = v.rot === ROT_ID ? cloneCube(cube) : relabelCube(cube, v.rot);
    if (v.inv) vcube = invertCube(vcube);
    const r = search.solveVariant(vcube, plan.nodesPerVariant, plan.maxLen);
    let moves = null;
    if (r.moves !== null) {
      moves = r.moves.map((m) => unmapMove(m, v.rotInv));
      if (v.inv) moves = invertMoves(moves);
    }
    perVariant.push({ name: v.name, len: r.len, nodes: r.nodes, aborted: r.aborted, d1Nodes: r.d1Nodes, p1Solutions: r.p1Solutions, p2Calls: r.p2Calls, p2Solved: r.p2Solved });
    if (r.len !== null && (best === null || r.len < best.len)) best = { len: r.len, moves, variant: v.name };
  }
  if (best !== null) {
    // Replay-verify on the original cube; never emit an unverified solution.
    const c = cloneCube(cube);
    applyMoves(c, best.moves);
    if (!isSolved(c)) return { moves: null, len: null, perVariant, nodes: perVariant.reduce((a, v) => a + v.nodes, 0), verifyFailed: true };
  }
  return {
    moves: best === null ? null : best.moves,
    len: best === null ? null : best.len,
    variant: best === null ? null : best.variant,
    perVariant,
    nodes: perVariant.reduce((a, v) => a + v.nodes, 0),
  };
}


// ---------------------------------------------------------------- entry driver
// Reads every instance under /input (or MAKEFUN_INPUT_DIR), solves it with
// six two-phase variants (3 axes x cube/inverse, 1,000,000 nodes each),
// writes /output/<id>/solution.txt. Node-budgeted only: no clock, no randomness,
// no environment reads except the kit-mandated input/output dirs.
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const T = getTables();
const PLAN = { nodesPerVariant: 1000000, maxLen: 21 };
for (const id of readdirSync(I).sort()) {
  let text = '\n';
  try {
    const fl = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(fl);
    if (cube !== null) {
      const r = solveCube(T, cube, PLAN);
      if (r.moves !== null) text = r.moves.map(moveName).join(' ') + '\n';
    }
  } catch {
    text = '\n';
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), text);
}
