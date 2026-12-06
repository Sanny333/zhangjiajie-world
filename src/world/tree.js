/**
 * Procedural trees: a recursively branched skeleton skinned with tapered
 * tubes, hung with foliage quads from the shared atlas.
 *
 * Every tree is built normalised to a height of 1, so an instance's scale is
 * its height in metres. Bark and leaves share one atlas and therefore one
 * material, which is what lets a whole tree be a single instanced geometry.
 *
 * The same spec produces several levels of detail; see `buildTree`.
 */

import * as THREE from 'three';
import { TILE, tileRect } from './treeAtlas.js';

/* ------------------------------------------------------------------ *
 * Geometry accumulator
 * ------------------------------------------------------------------ */

class MeshBuilder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.uv = [];
    this.col = [];
    /** 0 for wood, 1 for foliage — drives the extra flutter in the wind shader. */
    this.fol = [];
    this.idx = [];
  }

  get vertexCount() {
    return this.pos.length / 3;
  }

  vertex(p, n, u, v, c, foliage) {
    this.pos.push(p.x, p.y, p.z);
    this.nrm.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.col.push(c.r, c.g, c.b);
    this.fol.push(foliage);
  }

  quad(a, b, c, d) {
    this.idx.push(a, b, c, a, c, d);
  }

  toGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('foliage', new THREE.Float32BufferAttribute(this.fol, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/* ------------------------------------------------------------------ *
 * Maths helpers
 * ------------------------------------------------------------------ */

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

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();

/** A unit vector perpendicular to `dir`, stable across a whole branch. */
function firstNormal(dir, out) {
  out.set(0, 1, 0);
  if (Math.abs(dir.y) > 0.92) out.set(1, 0, 0);
  out.addScaledVector(dir, -out.dot(dir));
  return out.normalize();
}

/** Parallel transport: slide `n` along to stay perpendicular to `dir`. */
function transport(n, dir, out) {
  out.copy(n).addScaledVector(dir, -n.dot(dir));
  if (out.lengthSq() < 1e-10) return firstNormal(dir, out);
  return out.normalize();
}

/** Rotates `dir` away from itself by `angle`, around azimuth `az`. */
function branchOut(dir, angle, az, out) {
  firstNormal(dir, _c);
  _d.crossVectors(dir, _c);
  const side = _a.copy(_c).multiplyScalar(Math.cos(az)).addScaledVector(_d, Math.sin(az));
  return out
    .copy(dir)
    .multiplyScalar(Math.cos(angle))
    .addScaledVector(side, Math.sin(angle))
    .normalize();
}

/* ------------------------------------------------------------------ *
 * Tube skinning
 * ------------------------------------------------------------------ */

/**
 * Skins a polyline with a tapered tube.
 * @param {Array<{pos:THREE.Vector3, radius:number, dir:THREE.Vector3}>} path
 */
function emitTube(mb, path, sides, rect, colorAt) {
  if (path.length < 2) return;

  const ringStart = [];
  const nrm = new THREE.Vector3();
  const bin = new THREE.Vector3();
  const prevN = new THREE.Vector3();
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();

  firstNormal(path[0].dir, prevN);

  for (let i = 0; i < path.length; i++) {
    const node = path[i];
    transport(prevN, node.dir, nrm);
    prevN.copy(nrm);
    bin.crossVectors(node.dir, nrm).normalize();

    const v = rect.v0 + (i / (path.length - 1)) * (rect.v1 - rect.v0);
    ringStart.push(mb.vertexCount);

    // sides + 1 vertices so the seam has its own u = 1 copy.
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      n.copy(nrm).multiplyScalar(ca).addScaledVector(bin, sa).normalize();
      p.copy(node.pos).addScaledVector(n, node.radius);
      const u = rect.u0 + (s / sides) * (rect.u1 - rect.u0);
      mb.vertex(p, n, u, v, colorAt(node, a), 0);
    }
  }

  for (let i = 0; i < path.length - 1; i++) {
    const r0 = ringStart[i];
    const r1 = ringStart[i + 1];
    for (let s = 0; s < sides; s++) {
      mb.quad(r0 + s, r1 + s, r1 + s + 1, r0 + s + 1);
    }
  }
}

/** A single foliage card, normal faked outward so the canopy shades as a mass. */
function emitLeafQuad(mb, centre, axis, spin, size, rect, colour, outward) {
  // Build an orthonormal frame: `up` along the twig, `side` across it.
  firstNormal(axis, _c);
  _d.crossVectors(axis, _c);
  const sx = _a.copy(_c).multiplyScalar(Math.cos(spin)).addScaledVector(_d, Math.sin(spin));
  const sy = _b.copy(axis);

  const n = _c.copy(outward).normalize();
  const hw = size * 0.5;

  const base = mb.vertexCount;
  const corners = [
    [-hw, 0],
    [hw, 0],
    [hw, size],
    [-hw, size],
  ];
  const uvs = [
    [rect.u0, rect.v0],
    [rect.u1, rect.v0],
    [rect.u1, rect.v1],
    [rect.u0, rect.v1],
  ];
  const p = new THREE.Vector3();
  for (let i = 0; i < 4; i++) {
    p.copy(centre).addScaledVector(sx, corners[i][0]).addScaledVector(sy, corners[i][1]);
    mb.vertex(p, n, uvs[i][0], uvs[i][1], colour, 1);
  }
  mb.quad(base, base + 1, base + 2, base + 3);
}

/* ------------------------------------------------------------------ *
 * Growth
 * ------------------------------------------------------------------ */

const DETAIL = [
  // high: every branch and a full canopy
  { levels: 0, sides: 0, segs: 0, children: 1.0, leaves: 1.0, crossed: true },
  // mid: one branch order fewer, single-sided foliage cards
  { levels: -1, sides: -2, segs: -1, children: 0.7, leaves: 0.62, crossed: false },
  // low: a trunk, a few limbs, and just enough leaves to hold a silhouette
  { levels: -2, sides: -3, segs: -2, children: 0.34, leaves: 0.3, crossed: false },
];

/**
 * Builds one tree.
 *
 * @param {object} spec    species description, see SPECIES below
 * @param {number} detail  0 = full, 1 = mid, 2 = coarse
 * @param {number} seed
 * @returns {THREE.BufferGeometry}
 */
export function buildTree(spec, detail = 0, seed = 1) {
  const D = DETAIL[Math.min(detail, DETAIL.length - 1)];
  const rand = rng(seed * 2654435761);
  const mb = new MeshBuilder();

  const barkRect = tileRect(spec.bark);
  const leafRect = tileRect(spec.foliage.tile);
  const barkCol = new THREE.Color(spec.barkColor);
  const barkDark = barkCol.clone().multiplyScalar(0.7);
  const leafCol = new THREE.Color(spec.leafColor);
  const leafDark = leafCol.clone().multiplyScalar(0.74);

  const maxLevels = Math.max(1, spec.branches.levels + D.levels);
  const scratch = new THREE.Vector3();
  const tmpCol = new THREE.Color();

  // Lights the bark: the side facing the sun is warmer, the underside darker.
  const barkColour = (node, angle) => {
    const lit = 0.5 + 0.5 * Math.cos(angle - 0.7);
    return tmpCol.copy(barkDark).lerp(barkCol, 0.35 + lit * 0.65);
  };

  /**
   * Traces a branch, skins it, and recurses.
   * @returns {void}
   */
  function grow(origin, dir, length, radius, depth, sway) {
    const bs = spec.branches;
    const sides = Math.max(3, (depth === 0 ? spec.trunk.sides : bs.sides[Math.min(depth - 1, bs.sides.length - 1)]) + D.sides);
    const segs = Math.max(2, (depth === 0 ? spec.trunk.segments : bs.segments[Math.min(depth - 1, bs.segments.length - 1)]) + D.segs);
    const taper = depth === 0 ? spec.trunk.taper : 0.72;
    const droop = depth === 0 ? 0 : bs.droop[Math.min(depth - 1, bs.droop.length - 1)];
    const upBias = depth === 0 ? 0 : (bs.upBias?.[Math.min(depth - 1, bs.upBias.length - 1)] ?? 0);

    // --- trace the centre line ------------------------------------
    const path = [];
    const p = origin.clone();
    const d = dir.clone().normalize();
    const curve = depth === 0 ? spec.trunk.curve : bs.curve ?? 0.28;

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      path.push({
        pos: p.clone(),
        radius: radius * (1 - taper * t) + radius * 0.06,
        dir: d.clone(),
        t,
      });
      if (i === segs) break;

      // Gravity drags the tip down, the shoot reaches for the light, and a
      // little noise stops every branch looking the same.
      d.y -= droop / segs;
      d.y += upBias / segs;
      d.x += (rand() - 0.5) * curve * sway / segs;
      d.z += (rand() - 0.5) * curve * sway / segs;
      d.normalize();
      p.addScaledVector(d, length / segs);
    }

    // --- skin it ---------------------------------------------------
    // Long trunks are split into sections so the bark repeats instead of
    // smearing one texture tile over ten metres.
    const sections = depth === 0 ? Math.max(1, Math.round(length / (radius * 9))) : 1;
    if (sections > 1) {
      const per = Math.max(1, Math.floor(segs / sections));
      for (let s = 0; s < sections; s++) {
        const from = s * per;
        const to = s === sections - 1 ? path.length - 1 : (s + 1) * per;
        if (to - from < 1) continue;
        emitTube(mb, path.slice(from, to + 1), sides, barkRect, barkColour);
      }
    } else {
      emitTube(mb, path, sides, barkRect, barkColour);
    }

    // --- foliage ----------------------------------------------------
    const f = spec.foliage;
    if (depth >= f.fromLevel || depth >= maxLevels) {
      const count = Math.max(1, Math.round(f.perTip * D.leaves * (1 + (maxLevels - depth) * 0.25)));
      for (let i = 0; i < count; i++) {
        const t = f.along ? f.along[0] + rand() * (f.along[1] - f.along[0]) : 0.3 + rand() * 0.7;
        const node = path[Math.min(path.length - 1, Math.floor(t * (path.length - 1)))];
        scratch
          .copy(node.pos)
          .addScaledVector(node.dir, (rand() - 0.5) * length * 0.16)
          .add(
            _a.set(
              (rand() - 0.5) * radius * 3,
              (rand() - 0.5) * radius * 3,
              (rand() - 0.5) * radius * 3
            )
          );

        // Foliage hangs a little, and faces away from the trunk.
        const axis = _b.copy(node.dir).normalize();
        axis.y -= f.droop ?? 0.25;
        axis.normalize();
        const outward = _d.set(scratch.x, 0, scratch.z);
        if (outward.lengthSq() < 1e-6) outward.set(0, 1, 0);
        outward.normalize().lerp(_a.set(0, 1, 0), 0.4).normalize();

        const size = f.size * (0.72 + rand() * 0.56);
        // Deeper inside the canopy is darker; the outside catches the light.
        const shade = Math.min(1, Math.hypot(scratch.x, scratch.z) / (f.size * 2.2));
        const colour = tmpCol.copy(leafDark).lerp(leafCol, 0.35 + shade * 0.65 * (0.8 + rand() * 0.4));

        emitLeafQuad(mb, scratch, axis, rand() * Math.PI, size, leafRect, colour, outward);
        if (D.crossed && rand() < 0.65) {
          emitLeafQuad(
            mb,
            scratch,
            axis,
            rand() * Math.PI + Math.PI / 2,
            size * 0.92,
            leafRect,
            colour,
            outward
          );
        }
      }
    }

    // --- children ----------------------------------------------------
    if (depth >= maxLevels) return;
    const bsCounts = spec.branches.counts;
    const want = bsCounts[Math.min(depth, bsCounts.length - 1)];
    const n = Math.max(depth === 0 ? 2 : 1, Math.round(want * D.children));

    const startT = depth === 0 ? spec.branches.start : 0.3;
    const angles = spec.branches.angle;
    const angle = angles[Math.min(depth, angles.length - 1)];
    const lenRatio = spec.branches.lengthRatio[Math.min(depth, spec.branches.lengthRatio.length - 1)];
    const radRatio = spec.branches.radiusRatio[Math.min(depth, spec.branches.radiusRatio.length - 1)];
    // Spiral the children around the parent, as real phyllotaxis does.
    const goldenAngle = 2.39996;
    let az = rand() * Math.PI * 2;

    for (let i = 0; i < n; i++) {
      const t = startT + (1 - startT) * ((i + 0.5) / n) + (rand() - 0.5) * 0.08;
      const node = path[Math.min(path.length - 1, Math.max(1, Math.round(t * (path.length - 1))))];
      az += goldenAngle;
      // Branches near the top of the parent leave at a tighter angle.
      const a = angle * (1.15 - t * 0.45) * (0.8 + rand() * 0.4);
      const childDir = branchOut(node.dir, a, az, new THREE.Vector3());
      const childLen = length * lenRatio * (0.75 + rand() * 0.5) * (1 - t * 0.3);
      const childRad = node.radius * radRatio * (0.8 + rand() * 0.4);
      if (childLen < 0.012 || childRad < 0.0015) continue;
      grow(node.pos.clone(), childDir, childLen, childRad, depth + 1, sway * 1.25);
    }
  }

  const start = new THREE.Vector3(0, 0, 0);
  const up = new THREE.Vector3(
    (rand() - 0.5) * spec.trunk.lean,
    1,
    (rand() - 0.5) * spec.trunk.lean
  ).normalize();
  grow(start, up, spec.trunk.height, spec.trunk.radius, 0, 1);

  // Optional root flare, which stops trunks looking like poles stuck in soil.
  if (spec.trunk.flare && detail < 2) {
    emitRootFlare(mb, spec, rand, barkRect, barkCol);
  }

  const geo = mb.toGeometry();
  normaliseHeight(geo);
  return geo;
}

function emitRootFlare(mb, spec, rand, rect, colour) {
  const n = 6;
  const r0 = spec.trunk.radius * 1.05;
  const tmp = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand() * 0.4;
    const dir = new THREE.Vector3(Math.cos(a), 0.72, Math.sin(a)).normalize();
    const len = spec.trunk.radius * (3.6 + rand() * 2.4);
    const path = [];
    const segs = 3;
    const p = new THREE.Vector3(Math.cos(a) * r0 * 0.6, 0, Math.sin(a) * r0 * 0.6);
    const d = new THREE.Vector3(-Math.cos(a) * 0.35, 1, -Math.sin(a) * 0.35).normalize();
    for (let s = 0; s <= segs; s++) {
      path.push({
        pos: p.clone(),
        radius: r0 * 0.5 * (1 - s / segs) + r0 * 0.12,
        dir: d.clone(),
        t: s / segs,
      });
      p.addScaledVector(d, len / segs);
    }
    void dir;
    emitTube(mb, path, 4, rect, () => tmp.copy(colour).multiplyScalar(0.8));
  }
}

/** Rescales so the tree is exactly 1 unit tall with its base at y = 0. */
function normaliseHeight(geo) {
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const h = bb.max.y - bb.min.y;
  if (h <= 1e-6) return;
  const pos = geo.attributes.position;
  const k = 1 / h;
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(i, pos.getX(i) * k, (pos.getY(i) - bb.min.y) * k, pos.getZ(i) * k);
  }
  pos.needsUpdate = true;
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
}

/* ------------------------------------------------------------------ *
 * Species
 * ------------------------------------------------------------------ */

export const SPECIES = {
  /** The windswept pine that crowns the Wulingyuan spires. */
  pine: {
    id: 'pine',
    bark: TILE.BARK_PINE,
    barkColor: 0x9a7a58,
    leafColor: 0x5a7f46,
    trunk: { height: 0.78, radius: 0.026, taper: 0.8, curve: 0.5, segments: 10, sides: 7, lean: 0.14, flare: true },
    branches: {
      levels: 3,
      counts: [8, 3, 2],
      start: 0.3,
      angle: [1.32, 1.05, 0.9],
      lengthRatio: [0.36, 0.56, 0.52],
      radiusRatio: [0.4, 0.58, 0.6],
      droop: [0.42, 0.5, 0.55],
      upBias: [0.1, 0.05, 0],
      sides: [5, 4, 3],
      segments: [5, 4, 3],
      curve: 0.3,
    },
    foliage: { tile: TILE.LEAF_NEEDLE, size: 0.125, perTip: 9, fromLevel: 2, droop: 0.35, along: [0.15, 1.0] },
  },

  /** A broad, round-crowned hardwood for the damp valley floor. */
  broadleaf: {
    id: 'broadleaf',
    bark: TILE.BARK_OAK,
    barkColor: 0x9c8260,
    leafColor: 0x5f8a44,
    trunk: { height: 0.5, radius: 0.034, taper: 0.62, curve: 0.45, segments: 8, sides: 8, lean: 0.1, flare: true },
    branches: {
      levels: 4,
      counts: [4, 3, 3, 2],
      start: 0.42,
      angle: [0.95, 0.85, 0.8, 0.7],
      lengthRatio: [0.62, 0.66, 0.6, 0.55],
      radiusRatio: [0.56, 0.6, 0.62, 0.6],
      droop: [0.12, 0.2, 0.3, 0.38],
      upBias: [0.3, 0.2, 0.1, 0],
      sides: [6, 5, 4, 3],
      segments: [5, 4, 3, 3],
      curve: 0.4,
    },
    foliage: { tile: TILE.LEAF_BROAD, size: 0.13, perTip: 9, fromLevel: 2, droop: 0.2, along: [0.2, 1.0] },
  },

  /** A pale, slender tree with drooping foliage. */
  birch: {
    id: 'birch',
    bark: TILE.BARK_PALE,
    barkColor: 0xded7c6,
    leafColor: 0x7da457,
    trunk: { height: 0.72, radius: 0.018, taper: 0.66, curve: 0.55, segments: 9, sides: 6, lean: 0.2, flare: false },
    branches: {
      levels: 3,
      counts: [5, 3, 2],
      start: 0.4,
      angle: [1.0, 0.9, 0.85],
      lengthRatio: [0.46, 0.6, 0.58],
      radiusRatio: [0.46, 0.58, 0.6],
      droop: [0.35, 0.48, 0.6],
      upBias: [0.22, 0.08, 0],
      sides: [5, 4, 3],
      segments: [5, 4, 3],
      curve: 0.5,
    },
    foliage: { tile: TILE.LEAF_SLENDER, size: 0.12, perTip: 8, fromLevel: 2, droop: 0.5, along: [0.2, 1.0] },
  },

  /** Autumn maple, for colour through the valley. */
  maple: {
    id: 'maple',
    bark: TILE.BARK_OAK,
    barkColor: 0x917a5a,
    leafColor: 0xc07a3c,
    trunk: { height: 0.46, radius: 0.03, taper: 0.6, curve: 0.5, segments: 8, sides: 7, lean: 0.12, flare: true },
    branches: {
      levels: 4,
      counts: [4, 3, 2, 2],
      start: 0.38,
      angle: [1.0, 0.9, 0.82, 0.7],
      lengthRatio: [0.64, 0.66, 0.6, 0.56],
      radiusRatio: [0.54, 0.6, 0.6, 0.6],
      droop: [0.15, 0.24, 0.32, 0.4],
      upBias: [0.28, 0.16, 0.08, 0],
      sides: [6, 5, 4, 3],
      segments: [5, 4, 3, 3],
      curve: 0.42,
    },
    foliage: { tile: TILE.LEAF_AUTUMN, size: 0.135, perTip: 9, fromLevel: 2, droop: 0.22, along: [0.2, 1.0] },
  },

  /** The surreal note: a luminous tree, rare and mostly up on the islands. */
  spirit: {
    id: 'spirit',
    bark: TILE.BARK_PALE,
    barkColor: 0xeae5f3,
    leafColor: 0xa8f0e6,
    trunk: { height: 0.66, radius: 0.016, taper: 0.7, curve: 0.7, segments: 9, sides: 6, lean: 0.22, flare: false },
    branches: {
      levels: 3,
      counts: [5, 3, 2],
      start: 0.34,
      angle: [1.1, 0.95, 0.85],
      lengthRatio: [0.52, 0.62, 0.58],
      radiusRatio: [0.46, 0.58, 0.6],
      droop: [0.2, 0.3, 0.42],
      upBias: [0.3, 0.18, 0.06],
      sides: [5, 4, 3],
      segments: [5, 4, 3],
      curve: 0.62,
    },
    foliage: { tile: TILE.LEAF_SPIRIT, size: 0.13, perTip: 8, fromLevel: 2, droop: 0.3, along: [0.2, 1.0] },
  },

  /** A bare, weathered snag — every old forest has them. */
  snag: {
    id: 'snag',
    bark: TILE.BARK_OAK,
    barkColor: 0x9a8d7b,
    leafColor: 0x6d6050,
    trunk: { height: 0.72, radius: 0.028, taper: 0.78, curve: 0.8, segments: 8, sides: 6, lean: 0.25, flare: true },
    branches: {
      levels: 3,
      counts: [4, 2, 2],
      start: 0.4,
      angle: [1.2, 1.0, 0.9],
      lengthRatio: [0.42, 0.5, 0.45],
      radiusRatio: [0.42, 0.52, 0.55],
      droop: [0.1, 0.12, 0.15],
      upBias: [0.2, 0.1, 0],
      sides: [5, 4, 3],
      segments: [4, 3, 3],
      curve: 0.9,
    },
    foliage: { tile: TILE.TWIGS, size: 0.12, perTip: 1, fromLevel: 3, droop: 0.1, along: [0.5, 1.0] },
  },

  /**
   * A bamboo culm. Almost no taper and almost no branching: the whole
   * silhouette is a tall straight pole carrying its leaves in the top
   * third, which is what makes a grove of them read as a grove rather
   * than as thin trees.
   */
  bamboo: {
    id: 'bamboo',
    bark: TILE.BARK_PALE,
    barkColor: 0xa8c169,
    leafColor: 0x82bb4e,
    // radius is a fraction of height, so at a 17 m culm 0.0125 gave a pole
    // 40 cm across. Real bamboo is nearer a tenth of that.
    trunk: { height: 0.94, radius: 0.0042, taper: 0.95, curve: 0.22, segments: 16, sides: 7, lean: 0.07, flare: false },
    branches: {
      levels: 2,
      counts: [6, 3],
      start: 0.58,
      angle: [1.24, 1.08],
      lengthRatio: [0.17, 0.26],
      radiusRatio: [0.26, 0.45],
      droop: [0.26, 0.4],
      upBias: [0.34, 0.14],
      sides: [4, 3],
      segments: [3, 3],
      curve: 0.22,
    },
    foliage: { tile: TILE.LEAF_BAMBOO, size: 0.15, perTip: 6, fromLevel: 1, droop: 0.52, along: [0.18, 1.0] },
  },
};
