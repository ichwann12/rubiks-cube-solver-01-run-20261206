// Rubik's Cube solver — Kociemba two-phase algorithm, written from scratch.
// One program answers all 10 instances of a set in a single run.
//   node main.ts   (Node 22, stdlib only, no network, no wall clock)
// Input : $MAKEFUN_INPUT_DIR/<id>/cube.txt — 54-letter facelet string (Kociemba order U,R,F,D,L,B)
// Output: $MAKEFUN_OUTPUT_DIR/<id>/solution.txt — moves separated by spaces, half-turn metric.
//
// Method: phase 1 reaches the subgroup G1 (all corners/edges oriented, the four
// middle-layer edges in the middle layer); phase 2 solves inside G1 with the ten
// moves U,U2,U',D,D2,D',R2,L2,F2,B2. All move tables and pruning tables are built
// at startup by breadth-first search from the solved state, so the repository
// ships no lookup data. Search is iterative deepening on the TOTAL length with a
// fixed node budget per cube (never the clock), so two executions write the same
// bytes. Scrambles here are 16-18 moves, so par is 14-16 and short solutions
// (17-20 moves) score far above the house baseline's first-solution-at-22.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U R F D L B. Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7),
// edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11). A quarter turn of a face
// is {cp, co, ep, eo}: applying it to a cube sends the corner/edge that the
// table names at position `to` there, adding the orientation delta.
const FACES = 'URFDLB';
const BASIC_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const BASIC_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const BASIC_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Compose "apply A, then B": cp[to] = A.cp[B.cp[to]], co[to] = A.co[B.cp[to]] + B.co[to].
function composeMove(a: number[], b: number[]): number[] {
  const out = new Array(8);
  for (let to = 0; to < 8; to++) out[to] = a[b[to]];
  return out;
}
function composeCo(acp: number[], aco: number[], bcp: number[], bco: number[]): number[] {
  const out = new Array(8);
  for (let to = 0; to < 8; to++) out[to] = (aco[bcp[to]] + bco[to]) % 3;
  void acp;
  return out;
}
function composeEp(a: number[], b: number[]): number[] {
  const out = new Array(12);
  for (let to = 0; to < 12; to++) out[to] = a[b[to]];
  return out;
}
function composeEo(aep: number[], aeo: number[], bep: number[], beo: number[]): number[] {
  const out = new Array(12);
  for (let to = 0; to < 12; to++) out[to] = (aeo[bep[to]] + beo[to]) % 2;
  void aep;
  return out;
}

// The 18 moves: move = face * 3 + power (0 quarter, 1 half, 2 prime).
const MOVE_CP: number[][] = [];
const MOVE_CO: number[][] = [];
const MOVE_EP: number[][] = [];
const MOVE_EO: number[][] = [];
for (let f = 0; f < 6; f++) {
  const qcp = BASIC_CP[f]; const qco = BASIC_CO[f]; const qep = BASIC_EP[f]; const qeo = BASIC_EO[f];
  const hcp = composeMove(qcp, qcp); const hco = composeCo(qcp, qco, qcp, qco);
  const hep = composeEp(qep, qep); const heo = composeEo(qep, qeo, qep, qeo);
  const pcp = composeMove(hcp, qcp); const pco = composeCo(hcp, hco, qcp, qco);
  const pep = composeEp(hep, qep); const peo = composeEo(hep, heo, qep, qeo);
  MOVE_CP.push(qcp, hcp, pcp); MOVE_CO.push(qco, hco, pco);
  MOVE_EP.push(qep, hep, pep); MOVE_EO.push(qeo, heo, peo);
}
const MOVE_NAME: string[] = [];
for (let f = 0; f < 6; f++) for (const s of ['', '2', "'"]) MOVE_NAME.push(FACES[f] + s);
const moveFace = (m: number): number => (m / 3) | 0;
const moveInv = (m: number): number => moveFace(m) * 3 + (m % 3 === 1 ? 1 : 2 - (m % 3));
// Phase-2 moves only: U U2 U' D D2 D' R2 L2 F2 B2.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ------------------------------------------------------------ facelet parsing
// Facelet indices (0-based) of each corner/edge position, in the net's order.
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[]; }

function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  const seenC = new Set<number>(); const seenE = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c0 = s[CORNER_FACELET[i][ori]];
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === c0 && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ------------------------------------------------------------ combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) CNK[n].push(k === 0 ? 1 : n < k ? 0 : k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k]);
}
function lehmerIndex(p: number[]): number {
  let idx = 0;
  for (let i = 0; i < p.length - 1; i++) {
    let c = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[p.length - 1 - i];
  }
  return idx;
}
function lehmerDecode(idx: number, n: number): number[] {
  const pool = [0, 1, 2, 3, 4, 5, 6, 7].slice(0, n);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    out.push(pool.splice(q, 1)[0]);
    idx -= q * f;
  }
  return out;
}

// ------------------------------------------------------------ coordinates
const twistIndex = (co: number[]): number => {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
};
function coFromTwist(t: number): number[] {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
const flipIndex = (eo: number[]): number => {
  let t = 0;
  for (let i = 0; i < 11; i++) t = t * 2 + eo[i];
  return t;
};
function eoFromFlip(t: number): number[] {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = t % 2; sum += eo[i]; t = (t / 2) | 0; }
  eo[11] = sum % 2;
  return eo;
}
// Slice coordinate: which 4 of the 12 positions hold a middle-layer edge (8..11),
// colex index sum C(p_i, i+1). The middle layer at home is positions 8,9,10,11.
function sliceIndex(ep: number[]): number {
  let idx = 0; let k = 1;
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) { idx += CNK[p][k]; k++; }
  return idx;
}
const SLICE_SOLVED = 494; // positions {8,9,10,11}: C(8,1)+C(9,2)+C(10,3)+C(11,4)
function slicePositions(idx: number): boolean[] {
  const isSlice = new Array(12).fill(false);
  let rem = idx;
  let prev = 12;
  for (let k = 4; k >= 1; k--) {
    let p = prev - 1;
    while (p >= k - 1 && CNK[p][k] > rem) p--;
    isSlice[p] = true; rem -= CNK[p][k]; prev = p;
  }
  return isSlice;
}
const cpIndex = (cp: number[]): number => lehmerIndex(cp);
const epIndex = (ep: number[]): number => lehmerIndex(ep.slice(0, 8));
const slicePermIndex = (ep: number[]): number => lehmerIndex(ep.slice(8, 12).map((e) => e - 8));

// ------------------------------------------------------------ move tables
const TWIST_N = 2187, FLIP_N = 2048, SLICE_N = 495, CP_N = 40320, SP_N = 24;
const twistMove = new Int32Array(TWIST_N * 18);
const flipMove = new Int32Array(FLIP_N * 18);
const sliceMove = new Int32Array(SLICE_N * 18);
const cpMove10 = new Int32Array(CP_N * 10);
const epMove10 = new Int32Array(CP_N * 10);
const slicePermMove10 = new Int32Array(SP_N * 10);

function buildMoveTables(): void {
  for (let t = 0; t < TWIST_N; t++) {
    const co = coFromTwist(t);
    for (let m = 0; m < 18; m++) {
      const nco = new Array(8);
      for (let to = 0; to < 8; to++) nco[to] = (co[MOVE_CP[m][to]] + MOVE_CO[m][to]) % 3;
      twistMove[t * 18 + m] = twistIndex(nco);
    }
  }
  for (let t = 0; t < FLIP_N; t++) {
    const eo = eoFromFlip(t);
    for (let m = 0; m < 18; m++) {
      const neo = new Array(12);
      for (let to = 0; to < 12; to++) neo[to] = (eo[MOVE_EP[m][to]] + MOVE_EO[m][to]) % 2;
      flipMove[t * 18 + m] = flipIndex(neo);
    }
  }
  for (let s = 0; s < SLICE_N; s++) {
    const isSlice = slicePositions(s);
    for (let m = 0; m < 18; m++) {
      const ep = new Array(12);
      for (let to = 0; to < 12; to++) ep[to] = isSlice[MOVE_EP[m][to]] ? 8 : 0;
      sliceMove[s * 18 + m] = sliceIndex(ep);
    }
  }
  for (let c = 0; c < CP_N; c++) {
    const cp = lehmerDecode(c, 8);
    for (let k = 0; k < 10; k++) {
      const m = P2_MOVES[k];
      const ncp = new Array(8);
      for (let to = 0; to < 8; to++) ncp[to] = cp[MOVE_CP[m][to]];
      cpMove10[c * 10 + k] = lehmerIndex(ncp);
    }
  }
  for (let e = 0; e < CP_N; e++) {
    const seq = lehmerDecode(e, 8);
    const ep = seq.concat([8, 9, 10, 11]);
    for (let k = 0; k < 10; k++) {
      const m = P2_MOVES[k];
      const nep = new Array(12);
      for (let to = 0; to < 12; to++) nep[to] = ep[MOVE_EP[m][to]];
      epMove10[e * 10 + k] = lehmerIndex(nep.slice(0, 8));
    }
  }
  for (let s = 0; s < SP_N; s++) {
    const perm = lehmerDecode(s, 4);
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(perm.map((x) => x + 8));
    for (let k = 0; k < 10; k++) {
      const m = P2_MOVES[k];
      const nep = new Array(12);
      for (let to = 0; to < 12; to++) nep[to] = ep[MOVE_EP[m][to]];
      slicePermMove10[s * 10 + k] = lehmerIndex(nep.slice(8, 12).map((x) => x - 8));
    }
  }
}

// ------------------------------------------------------------ pruning tables (BFS)
function bfsPrune(sizeA: number, sizeB: number, moveA: Int32Array, moveB: Int32Array, nMoves: number, startA: number, startB: number): Int8Array {
  const size = sizeA * sizeB;
  const depth = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0; let tail = 0;
  const start = startA * sizeB + startB;
  depth[start] = 0; queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / sizeB) | 0; const b = cur % sizeB;
    const d = depth[cur];
    for (let m = 0; m < nMoves; m++) {
      const nxt = moveA[a * nMoves + m] * sizeB + moveB[b * nMoves + m];
      if (depth[nxt] < 0) { depth[nxt] = d + 1; queue[tail++] = nxt; }
    }
  }
  return depth;
}

let sliceFlipPrun: Int8Array;
let sliceTwistPrun: Int8Array;
let sliceCornerPrun: Int8Array;
let sliceEdgePrun: Int8Array;

function initTables(): void {
  buildMoveTables();
  sliceFlipPrun = bfsPrune(SLICE_N, FLIP_N, sliceMove, flipMove, 18, SLICE_SOLVED, 0);
  sliceTwistPrun = bfsPrune(SLICE_N, TWIST_N, sliceMove, twistMove, 18, SLICE_SOLVED, 0);
  sliceCornerPrun = bfsPrune(SP_N, CP_N, slicePermMove10, cpMove10, 10, 0, 0);
  sliceEdgePrun = bfsPrune(SP_N, CP_N, slicePermMove10, epMove10, 10, 0, 0);
}

// ------------------------------------------------------------ other UD axes
// Phase-1 depth depends on which pair of opposite faces plays U/D. Trying the
// other two axes finds shorter solutions on many cubes. The axis change is the
// automorphism "rotate the cube, then rename its colours by the same face map":
// a physical rotation alone moves the pieces (and the target with them), a
// renaming alone moves the target; composed, the solved state is fixed, so a
// solution of the transformed cube maps back to a solution of this one, with
// each move's face sent through the inverse face map and its power unchanged.
// The rotation is derived from the 3D geometry of the facelets (verified
// against the kit's corner/edge tables), the renaming from the colour names.
function faceletCoords(f: number, n: number): number[] {
  const r = ((n - 1) / 3) | 0; const c = (n - 1) % 3;
  if (f === 0) return [c - 1, 1, r - 1]; // U
  if (f === 1) return [1, 1 - r, 1 - c]; // R
  if (f === 2) return [c - 1, 1 - r, 1]; // F
  if (f === 3) return [c - 1, -1, 1 - r]; // D
  if (f === 4) return [-1, 1 - r, c - 1]; // L
  return [1 - c, 1 - r, -1]; // B
}
const FACE_CENTERS = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];

interface Rotation { rotCp: number[]; rotCo: number[]; rotEp: number[]; rotEo: number[]; rho: number[]; }

function deriveRotation(mat: (p: number[]) => number[]): Rotation {
  const rho = new Array(6);
  for (let f = 0; f < 6; f++) {
    const nc = mat(FACE_CENTERS[f]).join(',');
    rho[f] = FACE_CENTERS.findIndex((c) => c.join(',') === nc);
  }
  const faceCoordToIdx: Map<string, number>[] = [];
  for (let f = 0; f < 6; f++) {
    const m = new Map<string, number>();
    for (let n = 1; n <= 9; n++) m.set(faceletCoords(f, n).join(','), f * 9 + n - 1);
    faceCoordToIdx.push(m);
  }
  const P = new Array(54);
  for (let f = 0; f < 6; f++) for (let n = 1; n <= 9; n++) {
    const i = f * 9 + n - 1;
    P[i] = faceCoordToIdx[rho[f]].get(mat(faceletCoords(f, n)).join(',')) as number;
  }
  const rotCp = new Array(8); const rotCo = new Array(8);
  for (let p = 0; p < 8; p++) {
    const imgs = CORNER_FACELET[p].map((i) => P[i]);
    for (let q = 0; q < 8; q++) {
      const tq = CORNER_FACELET[q];
      for (let d = 0; d < 3; d++) {
        if (imgs[0] === tq[d % 3] && imgs[1] === tq[(1 + d) % 3] && imgs[2] === tq[(2 + d) % 3]) { rotCp[p] = q; rotCo[p] = d; }
      }
    }
  }
  const rotEp = new Array(12); const rotEo = new Array(12);
  for (let p = 0; p < 12; p++) {
    const imgs = EDGE_FACELET[p].map((i) => P[i]);
    for (let q = 0; q < 12; q++) {
      const tq = EDGE_FACELET[q];
      if (imgs[0] === tq[0] && imgs[1] === tq[1]) { rotEp[p] = q; rotEo[p] = 0; }
      if (imgs[0] === tq[1] && imgs[1] === tq[0]) { rotEp[p] = q; rotEo[p] = 1; }
    }
  }
  return { rotCp, rotCo, rotEp, rotEo, rho };
}

function rotateCubie(c: Cubie, R: Rotation): Cubie {
  const cp = new Array(8); const co = new Array(8); const ep = new Array(12); const eo = new Array(12);
  for (let p = 0; p < 8; p++) { cp[R.rotCp[p]] = c.cp[p]; co[R.rotCp[p]] = (c.co[p] + R.rotCo[p]) % 3; }
  for (let p = 0; p < 12; p++) { ep[R.rotEp[p]] = c.ep[p]; eo[R.rotEp[p]] = (c.eo[p] + R.rotEo[p]) % 2; }
  return { cp, co, ep, eo };
}

// Renaming a piece's colours: the canonical name is the renamed triple rotated
// (corners) or the renamed pair, swapped when needed (edges); the orientation
// shift is exactly that rotation/swap.
function renameCorner(c: number, sg: Record<string, string>): [number, number] {
  const renamed = CORNER_COLOR[c].split('').map((ch) => sg[ch]).join('');
  for (let r = 0; r < 3; r++) {
    const rot = renamed.slice(r) + renamed.slice(0, r);
    const idx = CORNER_COLOR.indexOf(rot);
    if (idx >= 0) return [idx, r];
  }
  return [-1, 0];
}
function renameEdge(e: number, sg: Record<string, string>): [number, number] {
  const renamed = EDGE_COLOR[e].split('').map((ch) => sg[ch]).join('');
  const idx = EDGE_COLOR.indexOf(renamed);
  if (idx >= 0) return [idx, 0];
  return [EDGE_COLOR.indexOf(renamed[1] + renamed[0]), 1];
}
function relabelCubie(c: Cubie, sg: Record<string, string>): Cubie {
  const cp = new Array(8); const co = new Array(8); const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const [ni, rot] = renameCorner(c.cp[i], sg);
    cp[i] = ni; co[i] = (c.co[i] + rot) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const [ni, sw] = renameEdge(c.ep[i], sg);
    ep[i] = ni; eo[i] = (c.eo[i] + sw) % 2;
  }
  return { cp, co, ep, eo };
}

const ROT_X = deriveRotation((p) => [p[0], -p[2], p[1]]); // +90 about x: new UD axis is old F/B
const ROT_Z = deriveRotation((p) => [-p[1], p[0], p[2]]); // +90 about z: new UD axis is old R/L
// For each rotation: the colour renaming (same map as the face map) and the
// inverse face map, to translate solution moves back to this cube's faces.
function axisData(R: Rotation): { sg: Record<string, string>; invFace: number[] } {
  const sg: Record<string, string> = {};
  for (let f = 0; f < 6; f++) sg[FACES[f]] = FACES[R.rho[f]];
  const invFace = new Array(6);
  for (let f = 0; f < 6; f++) invFace[R.rho[f]] = f;
  return { sg, invFace };
}
const AXIS_X = axisData(ROT_X);
const AXIS_Z = axisData(ROT_Z);

function transformCubie(c: Cubie, R: Rotation, sg: Record<string, string>): Cubie {
  return relabelCubie(rotateCubie(c, R), sg);
}

// ------------------------------------------------------------ search
// Fixed node budget per cube: deterministic (no clock), so repeated runs agree.
const NODES_PER_CUBE = 2_000_000;
const MAX_PHASE1_SOLUTIONS = 300;
// Nodes one phase-2 attempt may spend: a state whose lower bound is far below
// its true distance burns nodes proving shallow depths, so abandon it early and
// spend the budget on the many other phase-1 states instead.
const P2_NODE_CAP = 50_000;

let nodes = 0;
let nodeLimit = 0;
let aborted = false;
function countNode(): boolean {
  nodes++;
  if (nodes > nodeLimit) { aborted = true; return false; }
  return true;
}

interface P1Solution { moves: number[]; cpI: number; epI: number; spI: number; p2min: number; }

// Live cubie state for the phase-1 walk.
let sCp: number[] = []; let sCo: number[] = []; let sEp: number[] = []; let sEo: number[] = [];
const tCp = new Array(8); const tCo = new Array(8); const tEp = new Array(12); const tEo = new Array(12);
function applyMove(m: number): void {
  for (let to = 0; to < 8; to++) { tCp[to] = sCp[MOVE_CP[m][to]]; tCo[to] = (sCo[MOVE_CP[m][to]] + MOVE_CO[m][to]) % 3; }
  for (let to = 0; to < 12; to++) { tEp[to] = sEp[MOVE_EP[m][to]]; tEo[to] = (sEo[MOVE_EP[m][to]] + MOVE_EO[m][to]) % 2; }
  for (let i = 0; i < 8; i++) { sCp[i] = tCp[i]; sCo[i] = tCo[i]; }
  for (let i = 0; i < 12; i++) { sEp[i] = tEp[i]; sEo[i] = tEo[i]; }
}

let p1Moves: number[] = [];
let p1Found: P1Solution[] = [];
let p1Cap = 0;

function phase1DFS(depth: number, maxDepth: number, prevFace: number, twist: number, flip: number, slice: number): void {
  if (aborted || p1Found.length >= p1Cap) return;
  if (!countNode()) return;
  const h = Math.max(sliceFlipPrun[slice * FLIP_N + flip], sliceTwistPrun[slice * TWIST_N + twist]);
  if (depth + h > maxDepth) return;
  if (depth === maxDepth) {
    if (twist === 0 && flip === 0 && slice === SLICE_SOLVED) {
      const cpI = cpIndex(sCp); const epI = epIndex(sEp); const spI = slicePermIndex(sEp);
      const p2min = Math.max(sliceCornerPrun[spI * CP_N + cpI], sliceEdgePrun[spI * CP_N + epI]);
      p1Found.push({ moves: p1Moves.slice(), cpI, epI, spI, p2min });
    }
    return;
  }
  for (let m = 0; m < 18; m++) {
    if (moveFace(m) === prevFace) continue;
    const nt = twistMove[twist * 18 + m];
    const nf = flipMove[flip * 18 + m];
    const ns = sliceMove[slice * 18 + m];
    applyMove(m);
    p1Moves.push(m);
    phase1DFS(depth + 1, maxDepth, moveFace(m), nt, nf, ns);
    p1Moves.pop();
    applyMove(moveInv(m));
    if (aborted || p1Found.length >= p1Cap) return;
  }
}

// Phase-2 depth-limited DFS: the FIRST solution within maxDepth, or none.
// (No iterative deepening here: proving "no solution at depth d" for every d
// below the shortest costs more nodes than the whole rest of the search.
// Short totals come from trying many different phase-1 states, not from
// proving each phase-2 optimal.)
let p2Moves: number[] = [];
let p2Answer: number[] | null = null;
let p2Deadline = 0;
let p2Cut = false;
function phase2DFS(depth: number, maxDepth: number, prevFace: number, cpI: number, epI: number, spI: number): boolean {
  if (aborted) return false;
  if (!countNode()) return false;
  if (p2Deadline > 0 && nodes > p2Deadline) { p2Cut = true; return false; }
  const h = Math.max(sliceCornerPrun[spI * CP_N + cpI], sliceEdgePrun[spI * CP_N + epI]);
  if (depth + h > maxDepth) return false;
  if (cpI === 0 && epI === 0 && spI === 0) { p2Answer = p2Moves.slice(); return true; }
  if (depth === maxDepth) return false;
  for (let k = 0; k < 10; k++) {
    const m = P2_MOVES[k];
    if (moveFace(m) === prevFace) continue;
    p2Moves.push(m);
    if (phase2DFS(depth + 1, maxDepth, moveFace(m), cpMove10[cpI * 10 + k], epMove10[epI * 10 + k], slicePermMove10[spI * 10 + k])) return true;
    p2Moves.pop();
    if (aborted) return false;
  }
  return false;
}

// Shortest phase-2 solve of one G1 state within maxD2, by iterative deepening
// from its lower bound, abandoning the state when one attempt costs more than
// P2_NODE_CAP nodes: a state whose bound sits far below its true distance is
// a node sink, and the budget buys more trying other phase-1 states.
function phase2IDA(s: P1Solution, maxD2: number): number {
  p2Deadline = nodes + P2_NODE_CAP;
  for (let d2 = s.p2min; d2 <= maxD2; d2++) {
    p2Moves = []; p2Answer = null; p2Cut = false;
    if (phase2DFS(0, d2, -1, s.cpI, s.epI, s.spI)) { p2Deadline = 0; return d2; }
    if (aborted || p2Cut) { p2Deadline = 0; return -1; }
  }
  p2Deadline = 0;
  return -1;
}

function solveCube(cube: Cubie, budget: number): number[] {
  nodes = 0; nodeLimit = budget; aborted = false;
  sCp = cube.cp.slice(); sCo = cube.co.slice(); sEp = cube.ep.slice(); sEo = cube.eo.slice();
  const twist0 = twistIndex(cube.co);
  const flip0 = flipIndex(cube.eo);
  const slice0 = sliceIndex(cube.ep);
  const p1min = Math.max(sliceFlipPrun[slice0 * FLIP_N + flip0], sliceTwistPrun[slice0 * TWIST_N + twist0]);
  // Phase-1 solutions per depth, enumerated once and cached: the target loop
  // below retries the same states at larger phase-2 caps.
  const p1Cache: P1Solution[][] = [];
  const ensureP1 = (d1: number): P1Solution[] => {
    if (!p1Cache[d1]) {
      p1Found = []; p1Cap = MAX_PHASE1_SOLUTIONS; p1Moves = [];
      phase1DFS(0, d1, -1, twist0, flip0, slice0);
      p1Found.sort((a, b) => a.p2min - b.p2min);
      p1Cache[d1] = p1Found;
    }
    return p1Cache[d1];
  };
  // Target totals, low to high: the first target that yields a solution is the
  // best the enumerated states support. Good totals live at d1min+1, not at
  // d1min, whose few states usually need a long phase 2.
  for (let T = Math.max(p1min + 7, 16); T <= 22; T++) {
    if (aborted) break;
    for (let d1 = p1min; d1 <= Math.min(12, T - 7); d1++) {
      if (aborted) break;
      const sols = ensureP1(d1);
      const maxD2 = Math.min(T - d1, 18);
      for (const s of sols) {
        if (aborted) break;
        if (d1 + s.p2min > T) break; // sorted by p2min: nothing later can fit either
        const d2 = phase2IDA(s, maxD2);
        if (d2 >= 0) return s.moves.concat(p2Answer as number[]);
      }
    }
  }
  // Rescue pass: any solution at all, up to 26 moves, with a fresh budget.
  nodes = 0; nodeLimit = budget; aborted = false;
  for (let T = 23; T <= 26; T++) {
    if (aborted) break;
    for (let d1 = p1min; d1 <= 12; d1++) {
      if (aborted) break;
      const sols = ensureP1(d1);
      const maxD2 = Math.min(T - d1, 18);
      for (const s of sols) {
        if (aborted) break;
        if (d1 + s.p2min > T) break;
        const d2 = phase2IDA(s, maxD2);
        if (d2 >= 0) return s.moves.concat(p2Answer as number[]);
      }
    }
  }
  return []; // No solution found within budget; still a well-formed answer.
}

// Solve on all three UD axes and keep the shortest: each axis gets its own
// fixed node budget, so the total work stays bounded and deterministic.
function solveMulti(cube: Cubie): number[] {
  let best = solveCube(cube, NODES_PER_CUBE);
  const variants: { R: Rotation; invFace: number[]; sg: Record<string, string> }[] = [
    { R: ROT_X, invFace: AXIS_X.invFace, sg: AXIS_X.sg },
    { R: ROT_Z, invFace: AXIS_Z.invFace, sg: AXIS_Z.sg },
  ];
  for (const v of variants) {
    const moved = solveCube(transformCubie(cube, v.R, v.sg), NODES_PER_CUBE);
    if (moved.length > 0 && (best.length === 0 || moved.length < best.length)) {
      best = moved.map((m) => v.invFace[(m / 3) | 0] * 3 + (m % 3));
    }
  }
  return best;
}

// ------------------------------------------------------------ driver
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveMulti(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAME[m]).join(' ') + '\n');
}
