// Rubik's Cube solver — "Three-Axis Two-Phase"
// A clean-room implementation of Kociemba's two-phase algorithm, written for
// make.fun's rubiks-cube-solver-01-run-20261129. What makes it different from the
// house baseline (two-phase 1.0.0, which stops at its first solution of at most
// 22 moves):
//   1. it keeps searching for SHORTER solutions until a fixed node budget is
//      spent, instead of stopping at the first one;
//   2. it solves every cube under THREE U/D axes (U/D, R/L, F/B) and keeps the
//      best of the three, because the phase-1 depth depends on the axis;
//   3. the search is budgeted purely by nodes (never the clock), so two runs
//      of the program produce byte-identical outputs.
// Node 22, stdlib only, no network. Reads /input/<id>/cube.txt, writes
// /output/<id>/solution.txt (moves separated by single spaces, half-turn metric).
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- the cube
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7), edges UR UF UL UB DR DF DL DB
// FR FL BL BR (0..11). A cube is its cubies: cp/co (corners), ep/eo (edges).
// A quarter turn is a table: new cubie at slot `to` is the one the table names
// at `to`, with the orientation change the table names there.
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;
const FACES = 'URFDLB';

// The six clockwise quarter turns (face order U R F D L B), as cubie tables.
const TURN = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Move numbers: face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

class Cube {
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() {
    const c = new Cube();
    c.cp = this.cp.slice(); c.co = this.co.slice();
    c.ep = this.ep.slice(); c.eo = this.eo.slice();
    return c;
  }
  // Multiply by a quarter-turn table, corners only / edges only.
  cornerTurn(t) {
    const cp = new Array(8), co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = t.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + t.co[to]) % 3;
    }
    this.cp = cp; this.co = co;
    return this;
  }
  edgeTurn(t) {
    const ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = t.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + t.eo[to]) % 2;
    }
    this.ep = ep; this.eo = eo;
    return this;
  }
  turn(m) {
    const t = TURN[(m / 3) | 0];
    const n = (m % 3) + 1;
    for (let k = 0; k < n; k++) this.cornerTurn(t).edgeTurn(t);
    return this;
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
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
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

// The facelet string layout (Kociemba's order, faces U R F D L B, nine facelets
// each, read row by row as the face is seen from outside with U up).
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

// ---------------------------------------------------------------- coordinates
// The two-phase coordinates (Kociemba): corner twist (3^7), edge flip (2^11),
// the slice edges FR FL BL BR as a combination (495) times their order (24),
// the corner block URF..DLF (20160), the edge block UR..DF (20160), the edge
// triples UR..UL and UB..DF (1320 each), and the corner permutation parity.
const cnk = (n, k) => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
};
const factorial = (n) => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };
const rotLeft = (a, l, r) => { const t = a[l]; for (let i = l; i < r; i++) a[i] = a[i + 1]; a[r] = t; };
const rotRight = (a, l, r) => { const t = a[r]; for (let i = r; i > l; i--) a[i] = a[i - 1]; a[l] = t; };

// Index of the cubies `start..end` (corners or edges) as one number: the rank
// of their positions times the factorial of their count, plus the Lehmer code
// of their order. `fromEnd` ranks the positions from the far end instead.
function permIndex(isCorner, start, end, fromEnd) {
  const span = end - start;
  const perms = factorial(span + 1);
  const last = isCorner ? 7 : 11;
  const key = isCorner ? 'cp' : 'ep';
  const our = new Array(span + 1).fill(0);
  return {
    set(cube, index) {
      for (let i = 0; i <= span; i++) our[i] = i + start;
      let b = index % perms;
      let a = (index / perms) | 0;
      const perm = cube[key];
      for (let i = 0; i <= last; i++) perm[i] = -1;
      for (let j = 1; j <= span; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) { rotRight(our, 0, j); k--; }
      }
      let x = span;
      if (fromEnd) {
        for (let j = 0; j <= last; j++) {
          const c = cnk(last - j, x + 1);
          if (a - c >= 0) { perm[j] = our[span - x]; a -= c; x--; }
        }
      } else {
        for (let j = last; j >= 0; j--) {
          const c = cnk(j, x + 1);
          if (a - c >= 0) { perm[j] = our[x]; a -= c; x--; }
        }
      }
      return cube;
    },
    get(cube) {
      const perm = cube[key];
      for (let i = 0; i <= span; i++) our[i] = -1;
      let a = 0, b = 0, x = 0;
      if (fromEnd) {
        for (let j = last; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) { a += cnk(last - j, x + 1); our[span - x] = perm[j]; x++; }
        }
      } else {
        for (let j = 0; j <= last; j++) {
          if (start <= perm[j] && perm[j] <= end) { a += cnk(j, x + 1); our[x] = perm[j]; x++; }
        }
      }
      for (let j = span; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) { rotLeft(our, 0, j); k++; }
        b = (j + 1) * b + k;
      }
      return a * perms + b;
    },
  };
}

const COORD = {
  twist: {
    set(cube, v) {
      let parity = 0;
      for (let i = 6; i >= 0; i--) { const o = v % 3; v = (v / 3) | 0; cube.co[i] = o; parity += o; }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
    get(cube) { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i]; return v; },
  },
  flip: {
    set(cube, v) {
      let parity = 0;
      for (let i = 10; i >= 0; i--) { const o = v % 2; v = (v / 2) | 0; cube.eo[i] = o; parity += o; }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
    get(cube) { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i]; return v; },
  },
  URFtoDLF: permIndex(true, 0, 5),
  URtoUL: permIndex(false, 0, 2),
  UBtoDF: permIndex(false, 3, 5),
  URtoDF: permIndex(false, 0, 5),
  FRtoBR: permIndex(false, 8, 11, true),
};

const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- tables
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_SLICE2 = 24;
const N_FRtoBR = 11880, N_URFtoDLF = 20160, N_URtoDF = 20160, N_URtoUL = 1320, N_UBtoDF = 1320;

// A quarter turn flips the corner parity on U, F, L and B faces (not R, D).
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// Phase 2's moves: U U2 U' R2 F2 D D2 D' L2 B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// The moves allowed after a move of face f: no face twice running, and
// opposite faces only in the order U D, R L, F B.
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++)
    if (last === 6 || (face !== last && face !== last - 3))
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return Int8Array.from(out);
});
const NEXT2 = Array.from({ length: 7 }, (_, last) =>
  Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

const T = {};

function moveTable(isCorner, coord, size) {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = isCorner ? 'cornerTurn' : 'edgeTurn';
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        cube[apply](TURN[j]);
        table[i * 18 + j * 3 + k] = COORD[coord].get(cube);
      }
      cube[apply](TURN[j]);
    }
  }
  return table;
}

// Breadth-first distances from 0 over `moves`, where `next(i, m)` is the
// state reached from i by move m. 255 means unreachable (never happens here).
function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (table[j] === 255) { table[j] = depth + 1; done++; }
      }
    }
  }
  return table;
}

function initTables() {
  if (T.ready) return;
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.FRtoBR = moveTable(false, 'FRtoBR', N_FRtoBR);
  T.URFtoDLF = moveTable(true, 'URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable(false, 'URtoDF', N_URtoDF);
  T.URtoUL = moveTable(false, 'URtoUL', N_URtoUL);
  T.UBtoDF = moveTable(false, 'UBtoDF', N_UBtoDF);
  // Merging the two edge triples into the edge block: inside the subgroup the
  // triples only ever hold values under 336, so the table is 336 by 336.
  T.merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let clash = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { clash = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = clash ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  // Phase 1: how far (twist, slice) and (flip, slice) are from the subgroup.
  T.sliceTwist = pruningTable(N_SLICE * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  // Phase 2: how far (corner block, slice order, parity) and (edge block,
  // slice order, parity) are from solved, inside the subgroup.
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.ready = true;
}

// ---------------------------------------------------------------- the search
// Two-phase search with a node budget: phase 1 walks to the subgroup
// <U, D, R2, F2, L2, B2> by iterative deepening, and for every phase-1
// solution found, phase 2 walks inside the subgroup to solved. The search
// keeps the shortest solution it finds and goes on until its node budget is
// spent, so a bigger budget means a shorter answer. The node count is the
// only budget: no clock is read anywhere, so the search is deterministic.
function solveCube(cube, nodeBudget) {
  initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = 23; // one more than the longest solution taken
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) =>
    Math.max(T.sliceFlip[N_SLICE * flip + slice], T.sliceTwist[N_SLICE * twist + slice]);
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(
      T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity],
      T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity],
    );

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1,
        T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m],
        T.FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1,
        T.flip[flip * 18 + m], T.twist[twist * 18 + m],
        (T.FRtoBR[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodeBudget) };
}

// ---------------------------------------------------------------- orientations
// The subgroup phase 1 aims at is fixed by the U/D axis, and the phase-1
// depth of a cube depends on which axis that is. So every cube is solved
// under three axes — U/D, R/L and F/B — and the shortest answer wins.
// Relabelling the faces is a rotation of the facelet string: each facelet
// moves to its rotated position and its letter is renamed by the same map.
// A solution found under a relabelling maps back by the inverse face map,
// keeping the same power (a rotation never turns clockwise into
// counter-clockwise).
const CPOS = [[1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1], [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1]];
const EPOS = [[1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1], [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1], [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1]];
const FACEV = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
const posKey = (v) => v.join(',');
const slotByPos = new Map();
CPOS.forEach((p, i) => slotByPos.set(posKey(p), ['c', i]));
EPOS.forEach((p, i) => slotByPos.set(posKey(p), ['e', i]));

function faceletIndex(kind, slot, face) {
  const colors = kind === 'c' ? CORNER_COLOR[slot] : EDGE_COLOR[slot];
  const n = colors.indexOf(face);
  return n < 0 ? -1 : (kind === 'c' ? CORNER_FACELET : EDGE_FACELET)[slot][n];
}

// Position permutation of a face relabelling (old face -> new face) under the
// 3D rotation `rot` that sends each face's normal where the map says.
function relabelPerm(faceMap, rot) {
  const perm = new Array(54).fill(-1);
  const slots = [];
  for (let s = 0; s < 8; s++) for (const face of CORNER_COLOR[s]) slots.push(['c', s, face]);
  for (let s = 0; s < 12; s++) for (const face of EDGE_COLOR[s]) slots.push(['e', s, face]);
  for (const [kind, slot, face] of slots) {
    const pos = (kind === 'c' ? CPOS : EPOS)[slot];
    const [nk, ns] = slotByPos.get(posKey(rot(pos)));
    perm[faceletIndex(kind, slot, face)] = faceletIndex(nk, ns, faceMap[face]);
  }
  for (let fi = 0; fi < 6; fi++) perm[9 * fi + 4] = 9 * FACES.indexOf(faceMap[FACES[fi]]) + 4;
  return perm;
}

const AXES = [
  { faceMap: { U: 'U', R: 'R', F: 'F', D: 'D', L: 'L', B: 'B' }, rot: ([x, y, z]) => [x, y, z] },
  { faceMap: { U: 'R', R: 'D', D: 'L', L: 'U', F: 'F', B: 'B' }, rot: ([x, y, z]) => [y, -x, z] },
  { faceMap: { U: 'F', F: 'D', D: 'B', B: 'U', R: 'R', L: 'L' }, rot: ([x, y, z]) => [x, -z, y] },
];
const AXIS_PERMS = AXES.map((a) => relabelPerm(a.faceMap, a.rot));

function relabelFacelets(str, perm, faceMap) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[perm[i]] = faceMap[str[i]];
  return out.join('');
}
function inverseFaceMap(faceMap) {
  const inv = {};
  for (const [k, v] of Object.entries(faceMap)) inv[v] = k;
  return inv;
}

// ---------------------------------------------------------------- driver
// Nodes spent per axis on one cube. The whole set is 10 cubes times 3 axes,
// so 300M nodes in all: about 15 seconds here, and the budget is work, never
// the clock, so two runs agree byte for byte.
const NODES_PER_AXIS = 10000000;
// A cube that somehow finds no solution in any axis gets one last, larger
// search on the plain axis, so no instance is ever left unanswered.
const RESCUE_NODES = 50000000;

function solveOne(facelets) {
  const cube = Cube.fromFacelets(facelets);
  if (cube === null) return null;
  let best = null;
  let bestAxis = -1;
  const axisBest = [null, null, null];
  for (let ax = 0; ax < 3; ax++) {
    const axis = AXES[ax];
    const relabelled = Cube.fromFacelets(relabelFacelets(facelets, AXIS_PERMS[ax], axis.faceMap));
    if (relabelled === null) continue;
    const { moves } = solveCube(relabelled, NODES_PER_AXIS);
    if (!moves) continue;
    const inv = inverseFaceMap(axis.faceMap);
    const back = moves.map((m) => FACES.indexOf(inv[FACES[(m / 3) | 0]]) * 3 + (m % 3));
    axisBest[ax] = back;
    if (best === null || back.length < best.length) { best = back; bestAxis = ax; }
  }
  if (best === null) {
    const { moves } = solveCube(cube, RESCUE_NODES);
    if (moves) { best = moves; bestAxis = 0; axisBest[0] = moves; }
  }
  if (best === null) return null;
  // Verify the answer on the original cube before handing it in. The winning
  // axis is tried first; if it somehow mis-mapped, each axis's own answer is
  // tried in turn, and only an answer that really solves the cube is kept.
  const cands = [[best, bestAxis], [axisBest[0], 0], [axisBest[1], 1], [axisBest[2], 2]];
  for (const [cand, ax] of cands) {
    if (cand === null) continue;
    if (cube.clone().apply(cand).isSolved()) return { moves: cand, axis: ax };
  }
  return null;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const stats = [];
for (const id of readdirSync(I).sort()) {
  let st;
  try { st = statSync(join(I, id)); } catch { continue; }
  if (!st.isDirectory()) continue;
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const solved = solveOne(facelets);
  mkdirSync(join(O, id), { recursive: true });
  const text = solved === null ? '\n' : solved.moves.map(moveName).join(' ') + '\n';
  const outPath = join(O, id, 'solution.txt');
  writeFileSync(outPath, text);
  // Read the answer back: what was written must be byte for byte what was meant.
  if (readFileSync(outPath, 'utf8') !== text) throw new Error(`${id}/solution.txt read-back mismatch`);
  stats.push(`${id}: ${solved === null ? 'no solution' : solved.moves.length + ' moves (axis ' + solved.axis + ')'}`);
}
for (const line of stats) console.error(line);
