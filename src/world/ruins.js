/**
 * Ruins: walled compounds, temples, watchtowers and the odd shrine still
 * standing.
 *
 * Everything here is built out of *courses of individual blocks* rather than
 * out of boxes. A wall modelled as a box is a box however it is textured;
 * a wall modelled as eleven rows of jittered stones with a break running
 * along the top is masonry, and it costs about nine hundred triangles. The
 * expense is affordable because the pieces are built once as a handful of
 * variants and then instanced — a valley full of ruins is a few thousand
 * unique triangles, drawn hundreds of times.
 *
 * Collision reuses the fallen-log path through ObstacleField: a wall is a
 * horizontal run of cylinders, which is exactly what `addLying` already
 * builds. Raised floors register as decks, the same mechanism the floating
 * islands use to be landable.
 */

import * as THREE from 'three';
import { getTextures } from './textures.js';
import { clamp, lerp, smoothstep } from './noise.js';

const COURSE = 0.4;          // height of one block course
const BLOCK_MIN = 0.46;
const BLOCK_MAX = 0.92;
const JOINT = 0.035;         // mortar gap between blocks

/** A deterministic stream, so every piece is reproducible from its seed. */
function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/* ------------------------------------------------------------------ *
 * Geometry accumulator
 * ------------------------------------------------------------------ */

const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();

class Accum {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.uv = [];
    this.col = [];
    this.idx = [];
  }

  get triangles() {
    return this.idx.length / 3;
  }

  /**
   * A dressed block: a box whose top face is inset, so every stone has a
   * worn chamfer instead of a razor edge. Flat-shaded — each face gets its
   * own vertices — because masonry wants hard facets.
   */
  block(m, w, h, d, inset, r, g, b) {
    const hx = w / 2;
    const hz = d / 2;
    const tx = hx - inset;
    const tz = hz - inset;
    // 0..3 bottom ring, 4..7 top ring, counter-clockwise from -x-z.
    const corners = [
      [-hx, 0, -hz], [hx, 0, -hz], [hx, 0, hz], [-hx, 0, hz],
      [-tx, h, -tz], [tx, h, -tz], [tx, h, tz], [-tx, h, tz],
    ];
    const faces = [
      [0, 1, 5, 4], // -z
      [1, 2, 6, 5], // +x
      [2, 3, 7, 6], // +z
      [3, 0, 4, 7], // -x
      [4, 5, 6, 7], // top
      [3, 2, 1, 0], // bottom
    ];
    const uvScale = 0.42;
    for (const f of faces) {
      const base = this.pos.length / 3;
      const p = f.map((i) => corners[i]);
      // Face normal from the first triangle, in object space.
      const ax = p[1][0] - p[0][0];
      const ay = p[1][1] - p[0][1];
      const az = p[1][2] - p[0][2];
      const bx = p[2][0] - p[0][0];
      const by = p[2][1] - p[0][1];
      const bz = p[2][2] - p[0][2];
      _n.set(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx).normalize();
      _n.transformDirection(m);
      for (let k = 0; k < 4; k++) {
        _v.set(p[k][0], p[k][1], p[k][2]).applyMatrix4(m);
        this.pos.push(_v.x, _v.y, _v.z);
        this.nrm.push(_n.x, _n.y, _n.z);
        // World-ish planar UVs so the stone grain does not swim between
        // blocks of different sizes.
        this.uv.push((_v.x + _v.z) * uvScale, (_v.y + _v.z * 0.33) * uvScale);
        this.col.push(r, g, b);
      }
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  /** A vertical prism — column drums, posts, finials. */
  prism(m, sides, rBottom, rTop, h, r, g, b, twist = 0) {
    const base = this.pos.length / 3;
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      const quad = [
        [Math.cos(a0) * rBottom, 0, Math.sin(a0) * rBottom],
        [Math.cos(a1) * rBottom, 0, Math.sin(a1) * rBottom],
        [Math.cos(a1 + twist) * rTop, h, Math.sin(a1 + twist) * rTop],
        [Math.cos(a0 + twist) * rTop, h, Math.sin(a0 + twist) * rTop],
      ];
      const b0 = this.pos.length / 3;
      const mid = (a0 + a1) / 2;
      _n.set(Math.cos(mid), (rBottom - rTop) / Math.max(h, 0.001), Math.sin(mid)).normalize();
      _n.transformDirection(m);
      for (const p of quad) {
        _v.set(p[0], p[1], p[2]).applyMatrix4(m);
        this.pos.push(_v.x, _v.y, _v.z);
        this.nrm.push(_n.x, _n.y, _n.z);
        this.uv.push((Math.atan2(p[2], p[0]) * 0.6 + 3) * 0.5, p[1] * 0.42);
        this.col.push(r, g, b);
      }
      this.idx.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3);
    }
    // Cap the top so a broken column is not hollow.
    const capBase = this.pos.length / 3;
    _n.set(0, 1, 0).transformDirection(m);
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 + twist;
      _v.set(Math.cos(a) * rTop, h, Math.sin(a) * rTop).applyMatrix4(m);
      this.pos.push(_v.x, _v.y, _v.z);
      this.nrm.push(_n.x, _n.y, _n.z);
      this.uv.push(Math.cos(a) * 0.5 + 0.5, Math.sin(a) * 0.5 + 0.5);
      this.col.push(r, g, b);
    }
    for (let i = 1; i < sides - 1; i++) this.idx.push(capBase, capBase + i, capBase + i + 1);
    void base;
  }

  /** Arbitrary quad, for roof surfaces. */
  quad(a, b, c, d, nx, ny, nz, u0, v0, u1, v1, cr, cg, cb) {
    const base = this.pos.length / 3;
    const pts = [a, b, c, d];
    const uvs = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    for (let k = 0; k < 4; k++) {
      this.pos.push(pts[k][0], pts[k][1], pts[k][2]);
      this.nrm.push(nx, ny, nz);
      this.uv.push(uvs[k][0], uvs[k][1]);
      this.col.push(cr, cg, cb);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  toGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** Per-block weathering: darker low down, where damp and moss collect. */
function blockTint(rand, y, height) {
  const damp = 1 - smoothstep(0, Math.max(height * 0.45, 1.2), y);
  const v = 0.82 + rand() * 0.3;
  return [
    v * (1 - damp * 0.16),
    v * (1 - damp * 0.08),
    v * (1 - damp * 0.2),
  ];
}

/* ------------------------------------------------------------------ *
 * Pieces
 * ------------------------------------------------------------------ */

/**
 * A wall section, laid in courses with a running bond.
 *
 * `ruin` is how far gone it is: 0 leaves the wall at full height, 1 leaves
 * little more than a footing. The break wanders along the length rather than
 * stepping evenly, which is the difference between a ruin and a crenellation.
 */
function makeWall(seed, { length = 6, height = 3.4, thickness = 0.72, ruin = 0.4 } = {}) {
  const rand = rng(seed);
  const a = new Accum();
  const rows = Math.max(1, Math.round(height / COURSE));
  // Three sines of different periods give a break line with no repeat you
  // can pick out by eye.
  const p1 = rand() * 6.3;
  const p2 = rand() * 6.3;
  const p3 = rand() * 6.3;
  const profile = (x) => {
    const u = x / length;
    const w =
      Math.sin(u * 5.1 + p1) * 0.5 +
      Math.sin(u * 11.3 + p2) * 0.3 +
      Math.sin(u * 2.3 + p3) * 0.5;
    return clamp(1 - ruin * (0.55 + w * 0.65), 0.08, 1);
  };

  for (let r = 0; r < rows; r++) {
    const y = r * COURSE;
    const bond = (r % 2) * 0.33;
    let x = -length / 2 + bond * BLOCK_MIN;
    while (x < length / 2 - 0.1) {
      const w = Math.min(lerp(BLOCK_MIN, BLOCK_MAX, rand()), length / 2 - x);
      if (w < 0.18) break;
      const cx = x + w / 2;
      const keep = (r + 0.5) / rows <= profile(cx) && rand() > 0.035;
      if (keep) {
        const d = thickness * lerp(0.9, 1.0, rand());
        const [cr, cg, cb] = blockTint(rand, y, height);
        _e.set((rand() - 0.5) * 0.018, (rand() - 0.5) * 0.05, (rand() - 0.5) * 0.02);
        _q.setFromEuler(_e);
        _v.set(cx, y + (rand() - 0.5) * 0.015, (rand() - 0.5) * 0.035);
        _s.set(1, 1, 1);
        _m.compose(_v, _q, _s);
        a.block(_m, w - JOINT, COURSE - JOINT * 0.6, d, 0.028, cr, cg, cb);
      }
      x += w;
    }
  }
  return { geometry: a.toGeometry(), length, height, thickness };
}

/** A column: stacked drums with a base and a bracket capital. */
function makeColumn(seed, { height = 4.2, radius = 0.34, ruin = 0 } = {}) {
  const rand = rng(seed);
  const a = new Accum();
  const drum = 0.52;
  const standing = height * (1 - ruin * lerp(0.45, 0.85, rand()));
  const drums = Math.max(1, Math.round(standing / drum));

  // Square base, two steps.
  const [br, bg, bb] = blockTint(rand, 0, height);
  _m.identity();
  a.block(_m, radius * 2.9, 0.2, radius * 2.9, 0.03, br, bg, bb);
  _m.makeTranslation(0, 0.2, 0);
  a.block(_m, radius * 2.45, 0.16, radius * 2.45, 0.03, br * 1.02, bg * 1.02, bb * 1.02);

  for (let i = 0; i < drums; i++) {
    const y = 0.36 + i * drum;
    const t0 = i / drums;
    const t1 = (i + 1) / drums;
    // Entasis: a column that tapers linearly looks like a pencil.
    const r0 = radius * (1 - 0.1 * t0 * t0 - 0.04 * t0);
    const r1 = radius * (1 - 0.1 * t1 * t1 - 0.04 * t1);
    const [cr, cg, cb] = blockTint(rand, y, height);
    _e.set(0, rand() * 0.4, (rand() - 0.5) * 0.012);
    _q.setFromEuler(_e);
    _v.set((rand() - 0.5) * 0.02, y, (rand() - 0.5) * 0.02);
    _s.set(1, 1, 1);
    _m.compose(_v, _q, _s);
    a.prism(_m, 12, r0, r1, drum - 0.02, cr, cg, cb);
  }

  if (ruin < 0.25) {
    // Capital: a spreading bracket, square on top to take a beam.
    const y = 0.36 + drums * drum;
    const [cr, cg, cb] = blockTint(rand, y, height);
    _m.makeTranslation(0, y, 0);
    a.prism(_m, 12, radius * 0.86, radius * 1.26, 0.22, cr, cg, cb);
    _m.makeTranslation(0, y + 0.22, 0);
    a.block(_m, radius * 2.7, 0.2, radius * 2.7, 0.03, cr, cg, cb);
  }

  return { geometry: a.toGeometry(), height: 0.36 + drums * drum, radius };
}

/** A stepped stone platform. The top face is walkable. */
function makePlinth(seed, { width = 9, depth = 7, height = 1.1 } = {}) {
  const rand = rng(seed);
  const a = new Accum();
  const steps = Math.max(2, Math.round(height / 0.38));
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    const y = (i * height) / steps;
    const inset = t * 0.5;
    const [cr, cg, cb] = blockTint(rand, y, height);
    // Each tier is laid as a ring of blocks rather than as one slab.
    const w = width - inset * 2;
    const d = depth - inset * 2;
    const th = height / steps;
    const ring = [
      [0, -d / 2 + 0.3, w, 0.6],
      [0, d / 2 - 0.3, w, 0.6],
      [-w / 2 + 0.3, 0, 0.6, d - 1.2],
      [w / 2 - 0.3, 0, 0.6, d - 1.2],
    ];
    for (const [ox, oz, bw, bd] of ring) {
      let run = 0;
      const along = bw > bd;
      const total = along ? bw : bd;
      while (run < total - 0.05) {
        const len = Math.min(lerp(0.7, 1.3, rand()), total - run);
        const c = run + len / 2 - total / 2;
        _v.set(ox + (along ? c : 0), y, oz + (along ? 0 : c));
        _q.identity();
        _s.set(1, 1, 1);
        _m.compose(_v, _q, _s);
        const [r2, g2, b2] = blockTint(rand, y, height);
        a.block(_m, along ? len - JOINT : bw, th, along ? bd : len - JOINT, 0.025, r2, g2, b2);
        run += len;
      }
    }
    // Fill: a plain top for the final tier so you can stand on it.
    if (i === steps - 1) {
      _m.makeTranslation(0, y, 0);
      a.block(_m, w - 1.0, th, d - 1.0, 0.02, cr * 0.98, cg * 0.98, cb * 0.98);
    }
  }
  return { geometry: a.toGeometry(), width, depth, height };
}

/** A flight of steps, rising along +Z. */
function makeSteps(seed, { width = 4, rise = 1.1, run = 2.2 } = {}) {
  const rand = rng(seed);
  const a = new Accum();
  const n = Math.max(2, Math.round(rise / 0.22));
  for (let i = 0; i < n; i++) {
    const y = (i * rise) / n;
    const z = -run / 2 + (run * (n - i)) / n / 2;
    const d = (run * (n - i)) / n;
    let x = -width / 2;
    while (x < width / 2 - 0.05) {
      const w = Math.min(lerp(0.8, 1.5, rand()), width / 2 - x);
      const [cr, cg, cb] = blockTint(rand, y, rise);
      _v.set(x + w / 2, y, z);
      _q.identity();
      _s.set(1, 1, 1);
      _m.compose(_v, _q, _s);
      a.block(_m, w - JOINT, rise / n, d, 0.02, cr, cg, cb);
      x += w;
    }
  }
  return { geometry: a.toGeometry(), width, rise, run };
}

/**
 * A hip roof with upturned eaves.
 *
 * Built as a height function over the footprint rather than as four
 * trapezoids, which is what lets the eaves curl: the lift is just another
 * term in the surface, strongest at the corners.
 */
function makeRoof(seed, { width = 8, depth = 6, rise = 2.1, overhang = 1.1 } = {}) {
  const rand = rng(seed);
  const a = new Accum();
  const W = width / 2 + overhang;
  const D = depth / 2 + overhang;
  const COLS = 34;
  const ROWS = 22;
  const aspect = D / W;

  const surface = (u, v) => {
    // Hip: the ridge runs along x, the ends fall away at the same pitch.
    const slope = Math.min(1 - Math.abs(v), (1 - Math.abs(u)) / aspect);
    let y = rise * clamp(slope, 0, 1);
    // Eave lift, strongest where the two edges meet.
    const edge = Math.max(Math.abs(v), Math.abs(u) * aspect);
    const curl = smoothstep(0.62, 1.0, edge);
    const corner = smoothstep(0.55, 1.0, Math.abs(u)) * smoothstep(0.5, 1.0, Math.abs(v));
    y += curl * curl * (0.26 + corner * 0.74) * 1.15;
    // Tiles: ribs running down the slope.
    y += Math.abs(Math.sin(u * W * 2.4)) * 0.035 * (1 - curl * 0.4);
    return y;
  };

  const P = (i, j) => {
    const u = (i / COLS) * 2 - 1;
    const v = (j / ROWS) * 2 - 1;
    return [u * W, surface(u, v), v * D];
  };

  const base = 0.86 + rand() * 0.12;
  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < COLS; i++) {
      const p00 = P(i, j);
      const p10 = P(i + 1, j);
      const p11 = P(i + 1, j + 1);
      const p01 = P(i, j + 1);
      const ax = p10[0] - p00[0];
      const ay = p10[1] - p00[1];
      const az = p10[2] - p00[2];
      const bx = p01[0] - p00[0];
      const by = p01[1] - p00[1];
      const bz = p01[2] - p00[2];
      _n.set(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx).normalize();
      if (_n.y < 0) _n.multiplyScalar(-1);
      // Missing tiles: holes get more likely toward the ridge, where the
      // timbers go first.
      const open = rand() < 0.055 * smoothstep(0.3, 1, p00[1] / rise);
      if (open) continue;
      const shade = base * lerp(0.9, 1.06, rand());
      a.quad(
        p00, p10, p11, p01,
        _n.x, _n.y, _n.z,
        i * 0.5, j * 0.5, (i + 1) * 0.5, (j + 1) * 0.5,
        shade * 0.84, shade * 0.86, shade * 0.92
      );
    }
  }

  // Ridge beam and its end ornaments.
  const rd = 0.2;
  _m.makeTranslation(0, rise + 0.1, 0);
  a.block(_m, width + overhang * 0.6, rd, rd * 1.6, 0.03, 0.8, 0.8, 0.86);
  for (const sx of [-1, 1]) {
    _e.set(0, 0, 0);
    _q.setFromEuler(_e);
    _v.set((sx * (width + overhang * 0.6)) / 2, rise + 0.26, 0);
    _s.set(1, 1, 1);
    _m.compose(_v, _q, _s);
    a.prism(_m, 6, 0.2, 0.06, 0.46, 0.78, 0.78, 0.84);
  }

  return { geometry: a.toGeometry(), width, depth, rise, overhang };
}

/** A squat brazier on a pedestal. */
function makeBrazier(seed) {
  const rand = rng(seed);
  const a = new Accum();
  const [cr, cg, cb] = blockTint(rand, 0, 1.4);
  _m.identity();
  a.block(_m, 0.86, 0.18, 0.86, 0.03, cr, cg, cb);
  _m.makeTranslation(0, 0.18, 0);
  a.prism(_m, 8, 0.3, 0.22, 0.86, cr, cg, cb);
  _m.makeTranslation(0, 1.04, 0);
  a.prism(_m, 10, 0.3, 0.52, 0.42, cr * 0.95, cg * 0.95, cb * 0.95);
  _m.makeTranslation(0, 1.42, 0);
  a.prism(_m, 10, 0.52, 0.48, 0.08, cr * 0.8, cg * 0.8, cb * 0.82);
  return { geometry: a.toGeometry(), height: 1.5 };
}

/** A memorial tablet on a plinth. */
function makeStele(seed) {
  const rand = rng(seed);
  const a = new Accum();
  const [cr, cg, cb] = blockTint(rand, 0, 2.6);
  _m.identity();
  a.block(_m, 1.5, 0.26, 1.0, 0.04, cr, cg, cb);
  _m.makeTranslation(0, 0.26, 0);
  a.block(_m, 1.1, 0.16, 0.74, 0.03, cr, cg, cb);
  _e.set(0, 0, (rand() - 0.5) * 0.09);
  _q.setFromEuler(_e);
  _v.set(0, 0.42, 0);
  _s.set(1, 1, 1);
  _m.compose(_v, _q, _s);
  a.block(_m, 0.86, 2.1, 0.3, 0.05, cr * 1.04, cg * 1.04, cb * 1.04);
  _m.compose(_v.set(0, 2.52, 0), _q, _s);
  a.prism(_m, 8, 0.48, 0.3, 0.3, cr, cg, cb);
  return { geometry: a.toGeometry(), height: 2.9 };
}

export const PIECES = {
  wallTall: () => makeWall(10111, { length: 6, height: 3.8, ruin: 0.22 }),
  wallBroken: () => makeWall(20222, { length: 6, height: 3.8, ruin: 0.62 }),
  wallStub: () => makeWall(30333, { length: 6, height: 3.8, ruin: 0.86 }),
  wallShort: () => makeWall(40444, { length: 3.2, height: 2.6, thickness: 0.6, ruin: 0.3 }),
  columnFull: () => makeColumn(50555, { height: 4.6, radius: 0.36 }),
  columnBroken: () => makeColumn(60666, { height: 4.6, radius: 0.36, ruin: 0.6 }),
  plinthBig: () => makePlinth(70777, { width: 12, depth: 9, height: 1.2 }),
  plinthSmall: () => makePlinth(80888, { width: 6.4, depth: 6.4, height: 0.8 }),
  steps: () => makeSteps(90999, { width: 4.2, rise: 1.2, run: 2.4 }),
  stepsSmall: () => makeSteps(91999, { width: 3, rise: 0.8, run: 1.6 }),
  roofBig: () => makeRoof(11212, { width: 11, depth: 8, rise: 2.4, overhang: 1.2 }),
  roofSmall: () => makeRoof(12323, { width: 6, depth: 6, rise: 1.7, overhang: 1.0 }),
  brazier: () => makeBrazier(13434),
  stele: () => makeStele(14545),
};

/* ------------------------------------------------------------------ *
 * Site planning
 * ------------------------------------------------------------------ */

let pieceCache = null;

/** Build every piece once. They are instanced, so this is the whole cost. */
export function getPieces() {
  if (pieceCache) return pieceCache;
  pieceCache = {};
  for (const [name, make] of Object.entries(PIECES)) pieceCache[name] = make();
  return pieceCache;
}

const KIND_RADIUS = { courtyard: 21, temple: 15, tower: 9, shrine: 8 };

/**
 * Lay out one site in its own frame: +Z is the way it faces, the origin sits
 * on the ground at its centre.
 *
 * `emit(piece, x, y, z, rot, sx, sz)` places a piece; `deck` registers a
 * walkable floor; `solid` registers collision.
 */
function layout(kind, rand, P, emit, deck, solid) {
  const wallKind = () => {
    const r = rand();
    return r < 0.42 ? 'wallTall' : r < 0.78 ? 'wallBroken' : 'wallStub';
  };

  /** A run of wall along one side, in sections, with an optional gateway. */
  const run = (cx, cz, rot, length, gate = 0) => {
    const sections = Math.max(1, Math.round(length / 6));
    const sl = length / sections;
    for (let i = 0; i < sections; i++) {
      const t = (i + 0.5) / sections - 0.5;
      const off = t * length;
      if (gate > 0 && Math.abs(off) < gate / 2) continue;
      const dx = Math.cos(rot) * off;
      const dz = -Math.sin(rot) * off;
      const name = wallKind();
      const sx = sl / P[name].length;
      emit(name, cx + dx, 0, cz + dz, rot, sx, 1);
      solid({
        type: 'wall',
        x: cx + dx,
        z: cz + dz,
        rot,
        length: sl,
        radius: P[name].thickness * 0.5,
        height: P[name].height,
      });
    }
  };

  if (kind === 'courtyard') {
    const W = 26;
    const D = 20;
    run(0, -D / 2, 0, W);
    run(0, D / 2, 0, W, 7);
    run(-W / 2, 0, Math.PI / 2, D);
    run(W / 2, 0, Math.PI / 2, D);
    // Gate posts and their braziers.
    for (const sx of [-1, 1]) {
      emit('columnFull', sx * 3.9, 0, D / 2, 0, 1, 1);
      solid({ type: 'post', x: sx * 3.9, z: D / 2, radius: 0.5, height: P.columnFull.height });
      emit('brazier', sx * 5.6, 0, D / 2 - 2.2, rand() * 6.3, 1, 1);
      solid({ type: 'post', x: sx * 5.6, z: D / 2 - 2.2, radius: 0.45, height: 1.5 });
    }
    // An inner hall, mostly gone.
    emit('plinthSmall', 0, 0, -1.5, 0, 1.3, 1.1);
    deck({ x: 0, z: -1.5, y: P.plinthSmall.height, halfW: 3.6, halfD: 3.1 });
    emit('stepsSmall', 0, 0, -1.5 + 3.5 + P.stepsSmall.run / 2, 0, 1, 1);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const name = rand() < 0.45 ? 'columnFull' : 'columnBroken';
        const x = sx * 3.2;
        const z = -1.5 + sz * 2.6;
        emit(name, x, P.plinthSmall.height, z, 0, 1, 1);
        solid({ type: 'post', x, z, radius: 0.48, height: P.plinthSmall.height + P[name].height });
      }
    }
    emit('stele', -8, 0, 4, rand() * 0.4 - 0.2, 1, 1);
    solid({ type: 'post', x: -8, z: 4, radius: 0.5, height: 2.9 });
    return;
  }

  if (kind === 'temple') {
    const pw = P.plinthBig.width;
    const pd = P.plinthBig.depth;
    emit('plinthBig', 0, 0, 0, 0, 1, 1);
    deck({ x: 0, z: 0, y: P.plinthBig.height, halfW: pw / 2 - 0.6, halfD: pd / 2 - 0.6 });
    emit('steps', 0, 0, pd / 2 + P.steps.run / 2 - 0.3, 0, 1.4, 1);

    const intact = rand() < 0.5;
    const colH = P.columnFull.height;
    for (let i = 0; i < 4; i++) {
      for (const sz of [-1, 1]) {
        const x = (i / 3 - 0.5) * (pw - 2.4);
        const z = sz * (pd / 2 - 1.3);
        const name = intact || rand() < 0.6 ? 'columnFull' : 'columnBroken';
        emit(name, x, P.plinthBig.height, z, 0, 1, 1);
        solid({
          type: 'post',
          x,
          z,
          radius: 0.5,
          height: P.plinthBig.height + P[name].height,
        });
      }
    }
    if (intact) {
      emit('roofBig', 0, P.plinthBig.height + colH + 0.2, 0, 0, 1, 1);
    }
    emit('stele', pw * 0.42, 0, pd / 2 + 3.4, 0, 1, 1);
    solid({ type: 'post', x: pw * 0.42, z: pd / 2 + 3.4, radius: 0.5, height: 2.9 });
    for (const sx of [-1, 1]) {
      emit('brazier', sx * (pw / 2 - 1.2), P.plinthBig.height, pd / 2 - 1.6, 0, 1, 1);
    }
    return;
  }

  if (kind === 'tower') {
    const S = 7.4;
    const storeys = 2 + (rand() < 0.4 ? 1 : 0);
    const wh = P.wallTall.height;
    for (let s = 0; s < storeys; s++) {
      const y = s * wh;
      const last = s === storeys - 1;
      for (let side = 0; side < 4; side++) {
        const rot = (side * Math.PI) / 2;
        const cx = Math.sin(rot) * (S / 2);
        const cz = Math.cos(rot) * (S / 2);
        const name = last ? (rand() < 0.5 ? 'wallBroken' : 'wallStub') : 'wallTall';
        emit(name, cx, y, cz, rot + Math.PI / 2, S / P[name].length, 1);
        solid({
          type: 'wall',
          x: cx,
          z: cz,
          rot: rot + Math.PI / 2,
          length: S,
          radius: P[name].thickness * 0.5,
          y0: y,
          height: P[name].height,
        });
      }
    }
    emit('brazier', 0, 0, S / 2 + 2.4, 0, 1, 1);
    return;
  }

  // shrine: small, intact, and meant to be walked into.
  const ph = P.plinthSmall.height;
  emit('plinthSmall', 0, 0, 0, 0, 1, 1);
  deck({ x: 0, z: 0, y: ph, halfW: 2.9, halfD: 2.9 });
  emit('stepsSmall', 0, 0, P.plinthSmall.depth / 2 + P.stepsSmall.run / 2 - 0.2, 0, 1, 1);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * 2.1;
      const z = sz * 2.1;
      emit('columnFull', x, ph, z, 0, 1, 1);
      solid({ type: 'post', x, z, radius: 0.46, height: ph + P.columnFull.height });
    }
  }
  emit('roofSmall', 0, ph + P.columnFull.height + 0.2, 0, 0, 1, 1);
  emit('brazier', 0, ph, -1.3, 0, 1, 1);
}

/**
 * Choose where the ruins go.
 *
 * Wants level, dry, open ground clear of the columns, and keeps sites well
 * apart so each reads as its own place rather than as a district.
 */
export function planRuins(world, trails, { seed = 4242, target = 17 } = {}) {
  const rand = rng(seed);
  const P = getPieces();
  const half = world.config.halfSize - 180;
  const sites = [];

  // A jittered scan, coarse enough to be quick and fine enough to find the
  // handful of genuinely flat shelves in a valley this folded.
  const STEP = 68;
  const candidates = [];
  for (let z = -half; z <= half; z += STEP) {
    for (let x = -half; x <= half; x += STEP) {
      const px = x + (rand() - 0.5) * STEP * 0.8;
      const pz = z + (rand() - 0.5) * STEP * 0.8;
      candidates.push({ x: px, z: pz, k: rand() });
    }
  }
  candidates.sort((a, b) => a.k - b.k);

  /**
   * How much level, unobstructed ground there is here.
   *
   * Measured rather than assumed. Choosing the kind first and then testing
   * whether it fits means the large kinds are tested against ground that
   * almost never suits them, and a valley this folded ends up with nothing
   * but watchtowers and shrines.
   */
  function fit(cx, cz, radius) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let a = 0; a < 12; a++) {
      const th = (a / 12) * Math.PI * 2;
      for (const f of [0.5, 1]) {
        const sx = cx + Math.cos(th) * radius * f;
        const sz = cz + Math.sin(th) * radius * f;
        const h = world.terrainHeight(sx, sz);
        if (world.surfaceHeight(sx, sz) > h + 1.2) return null;
        if (h < lo) lo = h;
        if (h > hi) hi = h;
      }
    }
    // A ruin pitched down a hillside looks like a mistake, not like a ruin.
    if (hi - lo > 4.2) return null;
    return (lo + hi) / 2;
  }

  // Largest first, so good ground gets the structure that deserves it.
  const bySize = ['courtyard', 'temple', 'tower', 'shrine'];
  const built = { courtyard: 0, temple: 0, tower: 0, shrine: 0 };

  for (const c of candidates) {
    if (sites.length >= target) break;

    const y0 = world.terrainHeight(c.x, c.z);
    if (y0 < world.waterLevelAt(c.x, c.z) + 3) continue;
    if (world.surfaceHeight(c.x, c.z) > y0 + 1.2) continue;

    let chosen = null;
    let chosenY = 0;
    for (const kind of bySize) {
      const r = KIND_RADIUS[kind];
      let tooClose = false;
      for (const s of sites) {
        if (Math.hypot(s.x - c.x, s.z - c.z) < r + s.radius + 150) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) break;
      const y = fit(c.x, c.z, r);
      if (y === null) continue;
      // Take the biggest that fits, but not so rigidly that the valley
      // fills up with one kind.
      const quota = Math.ceil(target / bySize.length) + 1;
      if (built[kind] >= quota && rand() < 0.75) continue;
      chosen = kind;
      chosenY = y;
      break;
    }
    if (!chosen) continue;

    built[chosen]++;
    sites.push({
      kind: chosen,
      x: c.x,
      z: c.z,
      y: chosenY - 0.35,
      rot: rand() * Math.PI * 2,
      radius: KIND_RADIUS[chosen],
    });
  }

  /**
   * Cliff-top houses.
   *
   * A few of the summits carry a shrine. They are the hardest places in the
   * valley to reach on foot — which is the point, now that bridges make
   * some of them reachable at all.
   */
  const summits = world.pillars
    .filter((p) => p.topY > world.terrainHeight(p.x, p.z) + 60)
    .sort((a, b) => b.radius - a.radius)
    .slice(0, 26);
  let perched = 0;
  for (const p of summits) {
    if (perched >= 4) break;
    const y = world.surfaceHeight(p.x, p.z);
    let flat = true;
    for (let a = 0; a < 8 && flat; a++) {
      const th = (a / 8) * Math.PI * 2;
      const h = world.surfaceHeight(p.x + Math.cos(th) * 5.4, p.z + Math.sin(th) * 5.4);
      if (Math.abs(h - y) > 2.2) flat = false;
    }
    if (!flat) continue;
    let tooClose = false;
    for (const s2 of sites) {
      if (Math.hypot(s2.x - p.x, s2.z - p.z) < 120) tooClose = true;
    }
    if (tooClose) continue;
    perched++;
    sites.push({
      kind: 'shrine',
      x: p.x,
      z: p.z,
      y: y - 0.2,
      rot: rand() * Math.PI * 2,
      radius: KIND_RADIUS.shrine,
      perched: true,
    });
  }

  // Expand each site into placements, decks and collision.
  const placements = [];
  const decks = [];
  const solids = [];
  for (const site of sites) {
    const cos = Math.cos(site.rot);
    const sin = Math.sin(site.rot);
    const toWorld = (lx, lz) => [
      site.x + lx * cos + lz * sin,
      site.z - lx * sin + lz * cos,
    ];
    const srand = rng((site.x * 7919 + site.z * 104729) >>> 0);

    layout(
      site.kind,
      srand,
      P,
      (piece, lx, ly, lz, rot, sx, sz) => {
        const [wx, wz] = toWorld(lx, lz);
        placements.push({ piece, x: wx, y: site.y + ly, z: wz, rot: rot + site.rot, sx, sz });
      },
      (d) => {
        const [wx, wz] = toWorld(d.x, d.z);
        decks.push({ x: wx, z: wz, y: site.y + d.y, halfW: d.halfW, halfD: d.halfD, rot: site.rot });
      },
      (s) => {
        const [wx, wz] = toWorld(s.x, s.z);
        solids.push({ ...s, x: wx, z: wz, rot: (s.rot ?? 0) + site.rot, baseY: site.y });
      }
    );
  }

  return { sites, placements, decks, solids };
}

/* ------------------------------------------------------------------ *
 * Scene
 * ------------------------------------------------------------------ */

export function buildRuins(world, plan) {
  const P = getPieces();
  const group = new THREE.Group();
  group.name = 'ruins';

  const stone = new THREE.MeshLambertMaterial({
    map: getTextures().stone,
    vertexColors: true,
    color: 0xb9b6ad,
    fog: true,
  });

  const byPiece = new Map();
  for (const p of plan.placements) {
    if (!byPiece.has(p.piece)) byPiece.set(p.piece, []);
    byPiece.get(p.piece).push(p);
  }

  const meshes = [];
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const mat = new THREE.Matrix4();

  for (const [name, list] of byPiece) {
    const mesh = new THREE.InstancedMesh(P[name].geometry, stone, list.length);
    mesh.name = `ruin-${name}`;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      e.set(0, p.rot, 0);
      q.setFromEuler(e);
      pos.set(p.x, p.y, p.z);
      scl.set(p.sx ?? 1, 1, p.sz ?? 1);
      mat.compose(pos, q, scl);
      mesh.setMatrixAt(i, mat);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = false;
    group.add(mesh);
    meshes.push(mesh);
  }

  for (const d of plan.decks) world.addRuinDeck(d);

  return {
    group,
    meshes,
    material: stone,
    sites: plan.sites,
    solids: plan.solids,
    get pieces() {
      return plan.placements.length;
    },
    dispose() {
      stone.dispose();
      for (const m of meshes) m.dispose();
    },
  };
}
