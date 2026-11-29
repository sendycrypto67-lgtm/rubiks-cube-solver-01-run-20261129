// Rubik's Cube solver for make.fun (rubiks-cube-solver-01-run-20261129).
//
// One program answers a set of 10 scrambled cubes: it reads /input/<id>/cube.txt
// (Kociemba facelet strings) and writes /output/<id>/solution.txt with a move
// string that solves each cube. The solver is Herbert Kociemba's two-phase
// algorithm, implemented here from scratch: a cubie model, coordinate tables
// built at start-up, and a depth-first phase-1 / phase-2 search. It is
// deterministic: the search is cut off by a fixed node count, never by the
// clock, so two runs write the same bytes. No file, network or environment
// input affects the answers; only the cubes in /input do.
//
// Half-turn metric: U, U2 and U' each count one move. A solution is a list of
// the 18 moves (face x 3 + power: 0 quarter, 1 half, 2 counter-quarter).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------- cube model
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges UR UF UL UB DR DF DL
// DB FR FL BL BR (0..11). A cube is its corner permutation + orientation and
// its edge permutation + orientation.
const FACES = 'URFDLB';
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// The six quarter turns, as cubie permutations and orientation changes. For
// each face, cp[to] is the corner that moves into position `to`, co[to] the
// twist added to it; ep/eo likewise for edges. (Standard cube geometry.)
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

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
  // Apply one basic quarter turn (a BASIC entry) to this cube.
  applyBasic(b) {
    const cp = new Array(8), co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = b.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + b.co[to]) % 3;
    }
    const ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = b.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + b.eo[to]) % 2;
    }
    this.cp = cp; this.co = co; this.ep = ep; this.eo = eo;
    return this;
  }
  // Move m (0..17): face m/3, power m%3 (0 quarter, 1 half, 2 counter).
  turn(m) {
    const b = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.applyBasic(b);
    return this;
  }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  // The 54-letter facelet string of this cube (Kociemba order).
  toFacelets() {
    const f = new Array(54);
    for (let i = 0; i < 6; i++) f[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) {
      const base = CORNER_COLOR[this.cp[i]];
      for (let k = 0; k < 3; k++) f[CORNER_FACELET[i][(k + this.co[i]) % 3]] = base[k];
    }
    for (let i = 0; i < 12; i++) {
      const base = EDGE_COLOR[this.ep[i]];
      for (let k = 0; k < 2; k++) f[EDGE_FACELET[i][(k + this.eo[i]) % 2]] = base[k];
    }
    return f.join('');
  }
}

// Facelet positions of each cubie (Kociemba order: faces U R F D L B, nine
// facelets each, row by row as seen from outside, F at the bottom of U's
// picture and at the top of D's). CORNER_FACELET[c] lists the three facelets
// of corner c in the order of its U/D, then the other two faces.
const faceIdx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [faceIdx('U', 9), faceIdx('R', 1), faceIdx('F', 3)],
  [faceIdx('U', 7), faceIdx('F', 1), faceIdx('L', 3)],
  [faceIdx('U', 1), faceIdx('L', 1), faceIdx('B', 3)],
  [faceIdx('U', 3), faceIdx('B', 1), faceIdx('R', 3)],
  [faceIdx('D', 3), faceIdx('F', 9), faceIdx('R', 7)],
  [faceIdx('D', 1), faceIdx('L', 9), faceIdx('F', 7)],
  [faceIdx('D', 7), faceIdx('B', 9), faceIdx('L', 7)],
  [faceIdx('D', 9), faceIdx('R', 9), faceIdx('B', 7)],
];
const EDGE_FACELET = [
  [faceIdx('U', 6), faceIdx('R', 2)],
  [faceIdx('U', 8), faceIdx('F', 2)],
  [faceIdx('U', 4), faceIdx('L', 2)],
  [faceIdx('U', 2), faceIdx('B', 2)],
  [faceIdx('D', 6), faceIdx('R', 8)],
  [faceIdx('D', 2), faceIdx('F', 8)],
  [faceIdx('D', 4), faceIdx('L', 8)],
  [faceIdx('D', 8), faceIdx('B', 8)],
  [faceIdx('F', 6), faceIdx('R', 4)],
  [faceIdx('F', 4), faceIdx('L', 6)],
  [faceIdx('B', 6), faceIdx('L', 4)],
  [faceIdx('B', 4), faceIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Parse a 54-letter facelet string into a Cube, or null when it is not a
// valid cube (wrong length, wrong centres, impossible permutation/orientation).
// The first facelet of each cubie is on its U/D face (corners and UD edges)
// or its F/B face (slice edges); a cubie is identified by the set of its
// colours, and its orientation by where its first colour sits.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = new Cube();
  for (let i = 0; i < 8; i++) {
    const f0 = s[CORNER_FACELET[i][0]], f1 = s[CORNER_FACELET[i][1]], f2 = s[CORNER_FACELET[i][2]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      const base = CORNER_COLOR[k];
      if (base.indexOf(f0) >= 0 && base.indexOf(f1) >= 0 && base.indexOf(f2) >= 0) { j = k; break; }
    }
    if (j < 0) return null;
    const base = CORNER_COLOR[j];
    let ori;
    if (f0 === base[0]) ori = 0;
    else if (f1 === base[0]) ori = 1;
    else if (f2 === base[0]) ori = 2;
    else return null;
    c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const f0 = s[EDGE_FACELET[i][0]], f1 = s[EDGE_FACELET[i][1]];
    let j = -1;
    for (let k = 0; k < 12; k++) {
      const base = EDGE_COLOR[k];
      if (base.indexOf(f0) >= 0 && base.indexOf(f1) >= 0 && f0 !== f1) { j = k; break; }
    }
    if (j < 0) return null;
    const base = EDGE_COLOR[j];
    let ori;
    if (f0 === base[0]) ori = 0;
    else if (f1 === base[0]) ori = 1;
    else return null;
    c.ep[i] = j; c.eo[i] = ori;
  }
  if (c.toFacelets() !== s) return null;
  return c;
}

// ------------------------------------------------------------ coordinates
// A coordinate is a small integer naming one aspect of a cube. The solver
// tracks coordinates instead of whole cubes, and precomputes move tables
// (what a move does to a coordinate) and pruning tables (how many moves at
// least are needed to restore a coordinate) once, then searches with them.
// Subset coordinates name a set of pieces by (a) which positions they sit in
// and (b) in what order: index = combRank * k! + permRank (colex + Lehmer).
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function Cnk(n, k) {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
function combRank(pos) {
  let a = 0;
  for (let r = 0; r < pos.length; r++) a += Cnk(pos[r], r + 1);
  return a;
}
function combUnrank(a, k, n) {
  const pos = new Array(k);
  let rem = a;
  for (let r = k; r >= 1; r--) {
    let p = r - 1;
    while (Cnk(p + 1, r) <= rem) p++;
    pos[r - 1] = p;
    rem -= Cnk(p, r);
  }
  return pos;
}
function permRank(ids) {
  const k = ids.length;
  let b = 0;
  const used = new Array(k).fill(false);
  for (let i = 0; i < k; i++) {
    let smaller = 0;
    for (let v = 0; v < ids[i]; v++) if (!used[v]) smaller++;
    b += smaller * FACT[k - 1 - i];
    used[ids[i]] = true;
  }
  return b;
}
function permUnrank(b, k) {
  const ids = new Array(k);
  const avail = Array.from({ length: k }, (_, i) => i);
  for (let i = 0; i < k; i++) {
    const f = FACT[k - 1 - i];
    const d = (b / f) | 0;
    b %= f;
    ids[i] = avail.splice(d, 1)[0];
  }
  return ids;
}
// The coordinate of the pieces lo..hi in the array `arr` (cp or ep) of
// length `total`. Positions outside the subset are ignored. `fromEnd`
// measures the combination from the last position, so that the solved state
// has coordinate 0 even when the subset sits at the end (the slice edges).
function subsetGet(arr, total, lo, hi, fromEnd) {
  const k = hi - lo + 1;
  const pos = [], ids = [];
  if (fromEnd) {
    let a = 0, x = 0;
    const our = new Array(k);
    for (let j = total - 1; j >= 0; j--) {
      if (arr[j] >= lo && arr[j] <= hi) {
        a += Cnk(total - 1 - j, x + 1);
        our[k - 1 - x] = arr[j] - lo;
        x++;
      }
    }
    return a * FACT[k] + permRank(our);
  }
  for (let p = 0; p < total; p++) {
    if (arr[p] >= lo && arr[p] <= hi) { pos.push(p); ids.push(arr[p] - lo); }
  }
  return combRank(pos) * FACT[k] + permRank(ids);
}
function subsetSet(arr, total, lo, hi, index, fromEnd) {
  const k = hi - lo + 1;
  const b = index % FACT[k];
  const a = (index / FACT[k]) | 0;
  const ids = permUnrank(b, k);
  let pos;
  if (fromEnd) {
    // The combination is the colex rank of the distances from the end;
    // convert those back to positions, then pair with the pieces in order.
    const qs = combUnrank(a, k, total);
    pos = new Array(k);
    for (let i = 0; i < k; i++) pos[i] = total - 1 - qs[k - 1 - i];
  } else {
    pos = combUnrank(a, k, total);
  }
  for (let p = 0; p < total; p++) arr[p] = -1;
  for (let r = 0; r < k; r++) arr[pos[r]] = ids[r] + lo;
}
// Corner orientation (0..2186): base-3 over the first seven corners.
function twistGet(c) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + c.co[i];
  return v;
}
function twistSet(c, v) {
  let s = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; s += c.co[i]; v = (v / 3) | 0; }
  c.co[7] = (3 - (s % 3)) % 3;
}
// Edge orientation (0..2047): base-2 over the first eleven edges.
function flipGet(c) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + c.eo[i];
  return v;
}
function flipSet(c, v) {
  let s = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; s += c.eo[i]; v = (v / 2) | 0; }
  c.eo[11] = s % 2;
}
// Corner parity: 0 when the corner permutation is even, 1 when odd.
function parityGet(c) {
  let inv = 0;
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (c.cp[i] > c.cp[j]) inv++;
  return inv % 2;
}
// A move flips corner parity exactly when it is a quarter turn (power 0 or
// 2); half turns keep it. PARITY_MOVE[parity][move] is the parity after it.
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// The coordinates this solver tracks, each as {get, set, size}.
const COORD = {
  twist: { get: twistGet, set: twistSet, size: 2187 },
  flip: { get: flipGet, set: flipSet, size: 2048 },
  FRtoBR: { get: (c) => subsetGet(c.ep, 12, 8, 11, true), set: (c, v) => subsetSet(c.ep, 12, 8, 11, v, true), size: 11880 },
  URFtoDLF: { get: (c) => subsetGet(c.cp, 8, 0, 5), set: (c, v) => subsetSet(c.cp, 8, 0, 5, v), size: 20160 },
  URtoDF: { get: (c) => subsetGet(c.ep, 12, 0, 5), set: (c, v) => subsetSet(c.ep, 12, 0, 5, v), size: 20160 },
  URtoUL: { get: (c) => subsetGet(c.ep, 12, 0, 2), set: (c, v) => subsetSet(c.ep, 12, 0, 2, v), size: 1320 },
  UBtoDF: { get: (c) => subsetGet(c.ep, 12, 3, 5), set: (c, v) => subsetSet(c.ep, 12, 3, 5, v), size: 1320 },
};

// Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2 (quarter turns of U and
// D, half turns of the rest). Phase 1 may use all 18 moves.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// Moves allowed after a move of face f: no face twice in a row, and opposite
// faces only in the order U before D, R before L, F before B.
function allowedAfter(last) {
  const out = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
    }
  }
  return out;
}
const NEXT1 = Array.from({ length: 7 }, (_, last) => Int8Array.from(allowedAfter(last)));
const NEXT2 = Array.from({ length: 7 }, (_, last) =>
  Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

// ------------------------------------------------------------------- tables
// Move tables: T.twist[i*18+m] is the twist coordinate after move m from a
// cube whose twist is i, and likewise for the other coordinates. Built by
// setting a cube to each coordinate value and turning it. (For URtoDF the
// entries for non-phase-2 moves can fall outside the coordinate's range;
// phase 2 never uses them.)
const T = {};
function buildMoveTable(name) {
  const coord = COORD[name];
  const table = new Int32Array(coord.size * 18);
  const cube = new Cube();
  for (let i = 0; i < coord.size; i++) {
    coord.set(cube, i);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        cube.applyBasic(BASIC[f]);
        table[i * 18 + f * 3 + k] = coord.get(cube);
      }
      cube.applyBasic(BASIC[f]);
    }
  }
  return table;
}
// Pruning tables by breadth-first search: the least moves needed to restore
// a coordinate (or a pair of coordinates) from any value to 0.
function buildPruning(size, moves, next) {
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
const ALL18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
function buildTables() {
  if (T.ready) return;
  T.twist = buildMoveTable('twist');
  T.flip = buildMoveTable('flip');
  T.FRtoBR = buildMoveTable('FRtoBR');
  T.URFtoDLF = buildMoveTable('URFtoDLF');
  T.URtoDF = buildMoveTable('URtoDF');
  T.URtoUL = buildMoveTable('URtoUL');
  T.UBtoDF = buildMoveTable('UBtoDF');
  // Slice coordinate (which edges sit in the four middle-slice positions) is
  // FRtoBR / 24. Combined tables are indexed by slice*2048+flip and
  // slice*2187+twist.
  const NS1 = 495, NS2 = 24;
  const sliceOf = (fr) => (fr / NS2) | 0;
  T.sliceFlip = buildPruning(NS1 * 2048, ALL18,
    (i, m) => {
      const slice = (i / 2048) | 0, flip = i % 2048;
      const fr = T.FRtoBR[slice * 24 * 18 + m];
      return sliceOf(fr) * 2048 + T.flip[flip * 18 + m];
    });
  T.sliceTwist = buildPruning(NS1 * 2187, ALL18,
    (i, m) => {
      const slice = (i / 2187) | 0, twist = i % 2187;
      const fr = T.FRtoBR[slice * 24 * 18 + m];
      return sliceOf(fr) * 2187 + T.twist[twist * 18 + m];
    });
  // Phase-2 pruning: distance to restore (URtoDF, FRtoBR, parity) and
  // (URFtoDLF, FRtoBR, parity), over the ten phase-2 moves. Index is
  // (24*coord + fr)*2 + parity.
  T.sliceURtoDFParity = buildPruning(NS2 * 20160 * 2, MOVES2,
    (i, m) => {
      const parity = i % 2, rest = (i / 2) | 0;
      const fr = rest % NS2, ur = (rest / NS2) | 0;
      return (NS2 * T.URtoDF[ur * 18 + m] + T.FRtoBR[fr * 18 + m]) * 2 + PARITY_MOVE[parity][m];
    });
  T.sliceURFtoDLFParity = buildPruning(NS2 * 20160 * 2, MOVES2,
    (i, m) => {
      const parity = i % 2, rest = (i / 2) | 0;
      const fr = rest % NS2, urf = (rest / NS2) | 0;
      return (NS2 * T.URFtoDLF[urf * 18 + m] + T.FRtoBR[fr * 18 + m]) * 2 + PARITY_MOVE[parity][m];
    });
  // Merge: the URtoDF coordinate from a URtoUL coordinate and a UBtoDF one.
  T.merge = new Int32Array(336 * 336);
  const a = new Cube(), b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let v = -1, ok = true;
      for (let i = 0; i < 12; i++) {
        if (a.ep[i] !== -1 && b.ep[i] !== -1) { ok = false; break; }
      }
      if (ok) {
        const c = new Cube();
        for (let i = 0; i < 12; i++) c.ep[i] = a.ep[i] !== -1 ? a.ep[i] : b.ep[i];
        v = COORD.URtoDF.get(c);
      }
      T.merge[x * 336 + y] = v;
    }
  }
  T.ready = true;
}

// ------------------------------------------------------------------ search
// Lower bounds: least moves to reach the subgroup G1 (phase 1), and least
// moves to finish from a G1 state (phase 2).
const dist1 = (flip, twist, slice) =>
  Math.max(T.sliceFlip[slice * 2048 + flip], T.sliceTwist[slice * 2187 + twist]);
const dist2 = (urtodf, urftodlf, frtobr, parity) =>
  Math.max(
    T.sliceURtoDFParity[(24 * urtodf + frtobr) * 2 + parity],
    T.sliceURFtoDLFParity[(24 * urftodlf + frtobr) * 2 + parity]);

// Two-phase search. `first` stops at the first solution found (a fast,
// guaranteed answer); otherwise it keeps searching for shorter ones until
// the node budget is spent. `maxNodes` is the whole search's node budget,
// so the result depends only on the cube, never on timing. Returns the best
// moves found (as move numbers) and the nodes spent. Phase 1 is tried at
// increasing depths (iterative deepening), so short prefixes are found first
// and the search never wanders down long branches before short ones.
function solve(cube, opts) {
  const maxLength = opts.maxLength ?? 22;
  const first = opts.first ?? false;
  const maxNodes = opts.maxNodes ?? 20000000;
  let nodes = 0;
  let stop = false;
  const flip0 = COORD.flip.get(cube), twist0 = COORD.twist.get(cube);
  const fr0 = COORD.FRtoBR.get(cube), slice0 = (fr0 / 24) | 0;
  const parity0 = parityGet(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube), ubtodf0 = COORD.UBtoDF.get(cube);
  const path = new Int8Array(maxLength + 1);
  let best = null, bestLen = maxLength + 1;

  // Phase 2: from a G1 state, find a solution of exactly `togo` moves.
  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++nodes > maxNodes) { stop = true; return false; }
    const lb = dist2(urtodf, urftodlf, frtobr, parity);
    if (togo === 0) return lb === 0;
    if (lb > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m], T.FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }
  // The phase-1 prefix in `path[0..d1)` reaches G1; replay it to get the
  // G1 coordinates, then try phase-2 lengths from the lower bound upward.
  // The first length that works is the shortest finish for this prefix.
  function startPhase2(d1) {
    let urftodlf = urftodlf0, frtobr = fr0, parity = parity0, urtoul = urtoul0, ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    if (urtodf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const lb = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = lb; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }
  // Phase 1: a depth-limited walk toward G1 over all 18 moves. Only flip,
  // twist and slice are tracked here; the rest is replayed in startPhase2.
  function phase1(depth, togo, flip, twist, slice, last) {
    if (++nodes > maxNodes) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], (T.FRtoBR[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }
  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(nodes, maxNodes) };
}

// --------------------------------------------------------------------- main
// Reads every cube in the input directory, solves it, and writes the move
// string. Two passes per cube: a fast first-solution pass (so an answer is
// guaranteed) and a longer improvement pass (so the answer is short). Every
// answer is replayed on the cube and checked solved before it is written.
// Runs only when this file is the program (not when imported for testing).
const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const NODE_BUDGET = 20000000;
buildTables();
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const fast = solve(cube, { maxLength: 22, first: true, maxNodes: NODE_BUDGET });
  let best = fast.moves;
  const improved = solve(cube, { maxLength: 22, first: false, maxNodes: NODE_BUDGET });
  if (improved.moves && (!best || improved.moves.length < best.length)) best = improved.moves;
  if (!best) throw new Error(`no solution found for ${id}`);
  const check = cube.clone();
  for (const m of best) check.turn(m);
  if (!check.isSolved()) throw new Error(`solution does not solve ${id}`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), best.map(moveName).join(' ') + '\n');
}
}
export { Cube, fromFacelets, buildTables, solve, moveName, COORD, T };
