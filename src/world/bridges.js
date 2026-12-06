/**
 * Rope-and-plank bridges slung between the summits.
 *
 * The columns are the one part of the valley you could previously only reach
 * by flying. A bridge gives the summits a second life as somewhere you can
 * walk to, which matters more once there is a reason to be up there.
 *
 * The deck is a catenary, and it is genuinely walkable: `surfaceHeight`
 * gains a span-deck test that projects a query onto the span and evaluates
 * the same curve the planks are built from, so the floor you stand on and
 * the floor you see are the same equation rather than two that have to be
 * kept in agreement.
 */

import * as THREE from 'three';
import { clamp, lerp } from './noise.js';

const PLANK_STEP = 0.52;
const DECK_HALF = 1.05;
const RAIL_HEIGHT = 1.08;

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

/** Deck height at parameter t along a span. Shared by mesh and collision. */
export function spanHeight(span, t) {
  return lerp(span.ay, span.by, t) - span.sag * 4 * t * (1 - t);
}

/* ------------------------------------------------------------------ *
 * Geometry
 * ------------------------------------------------------------------ */

class Builder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.col = [];
    this.idx = [];
    this._v = new THREE.Vector3();
    this._n = new THREE.Vector3();
  }

  /** A box given its centre, two in-plane axes and half extents. */
  box(cx, cy, cz, ax, ay, az, bx, by, bz, hw, hh, hd, r, g, b) {
    // a = along, b = across; up is their cross product.
    const ux = ay * bz - az * by;
    const uy = az * bx - ax * bz;
    const uz = ax * by - ay * bx;
    const corners = [];
    for (const sa of [-1, 1]) {
      for (const sb of [-1, 1]) {
        for (const su of [-1, 1]) {
          corners.push([
            cx + ax * hd * sa + bx * hw * sb + ux * hh * su,
            cy + ay * hd * sa + by * hw * sb + uy * hh * su,
            cz + az * hd * sa + bz * hw * sb + uz * hh * su,
          ]);
        }
      }
    }
    // Index order of the loop above: a,b,u each -1 then +1.
    const F = [
      [0, 1, 3, 2], [4, 6, 7, 5],
      [0, 4, 5, 1], [2, 3, 7, 6],
      [0, 2, 6, 4], [1, 5, 7, 3],
    ];
    for (const f of F) {
      const base = this.pos.length / 3;
      const p = f.map((i) => corners[i]);
      const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
      const e2 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
      this._n
        .set(
          e1[1] * e2[2] - e1[2] * e2[1],
          e1[2] * e2[0] - e1[0] * e2[2],
          e1[0] * e2[1] - e1[1] * e2[0]
        )
        .normalize();
      for (const q of p) {
        this.pos.push(q[0], q[1], q[2]);
        this.nrm.push(this._n.x, this._n.y, this._n.z);
        this.col.push(r, g, b);
      }
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  /**
   * A rope: a thin prism swept along a list of points. Five sides is enough
   * at the diameter these are drawn at, and the cost matters because a long
   * bridge carries six of them.
   */
  rope(points, radius, r, g, b, sides = 5) {
    const n = points.length;
    const rings = [];
    for (let i = 0; i < n; i++) {
      const p = points[i];
      const q = points[Math.min(n - 1, i + 1)];
      const o = points[Math.max(0, i - 1)];
      const tx = q[0] - o[0];
      const ty = q[1] - o[1];
      const tz = q[2] - o[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      // The span is never vertical, so a fixed world up is a stable frame.
      const rx = tz / tl;
      const rz = -tx / tl;
      const rl = Math.hypot(rx, rz) || 1;
      const ux = (ty / tl) * (rz / rl) * -1;
      const uyv = (tz / tl) * (rx / rl) - (tx / tl) * (rz / rl) * 0;
      void uyv;
      const upx = -(ty / tl) * (rx / rl);
      const upy = (tx / tl) * (rx / rl) + (tz / tl) * (rz / rl);
      const upz = -(ty / tl) * (rz / rl);
      void ux;
      const ring = [];
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const ca = Math.cos(a) * radius;
        const sa = Math.sin(a) * radius;
        ring.push([
          p[0] + (rx / rl) * ca + upx * sa,
          p[1] + upy * sa,
          p[2] + (rz / rl) * ca + upz * sa,
        ]);
      }
      rings.push(ring);
    }
    for (let i = 0; i < n - 1; i++) {
      for (let k = 0; k < sides; k++) {
        const k2 = (k + 1) % sides;
        const a = rings[i][k];
        const bb = rings[i][k2];
        const c = rings[i + 1][k2];
        const d = rings[i + 1][k];
        const base = this.pos.length / 3;
        this._n.set(a[0] - points[i][0], a[1] - points[i][1], a[2] - points[i][2]).normalize();
        for (const q of [a, bb, c, d]) {
          this.pos.push(q[0], q[1], q[2]);
          this.nrm.push(this._n.x, this._n.y, this._n.z);
          this.col.push(r, g, b);
        }
        this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
  }

  toGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

function buildSpan(b, span, rand) {
  const dx = span.bx - span.ax;
  const dz = span.bz - span.az;
  const len = Math.hypot(dx, dz);
  const ux = dx / len;
  const uz = dz / len;
  // Across the deck, horizontal.
  const px = -uz;
  const pz = ux;

  const steps = Math.max(8, Math.round(len / PLANK_STEP));
  const at = (t) => {
    const h = spanHeight(span, t);
    return [span.ax + dx * t, h, span.az + dz * t];
  };

  // Deck ropes, the two the planks are lashed to.
  for (const side of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const p = at(i / steps);
      pts.push([p[0] + px * DECK_HALF * side, p[1] - 0.06, p[2] + pz * DECK_HALF * side]);
    }
    b.rope(pts, 0.052, 0.3, 0.26, 0.21);
  }

  // Hand ropes, sagging a little more than the deck.
  const railPts = [[], []];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = at(t);
    const extra = Math.sin(t * Math.PI) * 0.16;
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? -1 : 1;
      railPts[s].push([
        p[0] + px * (DECK_HALF + 0.08) * side,
        p[1] + RAIL_HEIGHT - extra,
        p[2] + pz * (DECK_HALF + 0.08) * side,
      ]);
    }
  }
  b.rope(railPts[0], 0.045, 0.34, 0.29, 0.23);
  b.rope(railPts[1], 0.045, 0.34, 0.29, 0.23);

  // Hangers.
  for (let i = 3; i < steps - 2; i += 5) {
    const t = i / steps;
    const p = at(t);
    for (const side of [-1, 1]) {
      const x = p[0] + px * (DECK_HALF + 0.04) * side;
      const z = p[2] + pz * (DECK_HALF + 0.04) * side;
      const top = railPts[side < 0 ? 0 : 1][i][1];
      b.rope(
        [[x, p[1] - 0.05, z], [x, top, z]],
        0.028,
        0.33, 0.28, 0.22
      );
    }
  }

  // Planks.
  for (let i = 0; i <= steps; i++) {
    if (rand() < 0.045 && i > 2 && i < steps - 2) continue; // a missing board
    const t = i / steps;
    const p = at(t);
    const tilt = (rand() - 0.5) * 0.06;
    const shade = 0.72 + rand() * 0.34;
    // Slight yaw jitter: hand-laid boards are never square to the span.
    const j = (rand() - 0.5) * 0.08;
    const ax = ux * Math.cos(j) - px * Math.sin(j);
    const az = uz * Math.cos(j) - pz * Math.sin(j);
    const bx2 = px * Math.cos(j) + ux * Math.sin(j);
    const bz2 = pz * Math.cos(j) + uz * Math.sin(j);
    b.box(
      p[0], p[1] + tilt * 0.3, p[2],
      ax, 0, az,
      bx2, tilt, bz2,
      DECK_HALF + 0.12, 0.045, PLANK_STEP * 0.42,
      shade * 0.52, shade * 0.42, shade * 0.3
    );
  }

  // End posts and a lintel at each anchor.
  for (const end of [0, 1]) {
    const t = end === 0 ? 0.004 : 0.996;
    const p = at(t);
    for (const side of [-1, 1]) {
      const x = p[0] + px * (DECK_HALF + 0.16) * side;
      const z = p[2] + pz * (DECK_HALF + 0.16) * side;
      b.box(
        x, p[1] + 0.72, z,
        0, 1, 0,
        ux, 0, uz,
        0.1, 0.1, 0.95,
        0.42, 0.34, 0.25
      );
    }
    b.box(
      p[0], p[1] + 1.56, p[2],
      px, 0, pz,
      0, 1, 0,
      0.09, DECK_HALF + 0.3, 0.09,
      0.44, 0.36, 0.26
    );
  }
}

/* ------------------------------------------------------------------ *
 * Planning
 * ------------------------------------------------------------------ */

/**
 * Pick pairs of summits to join.
 *
 * Wants a span long enough to be worth crossing and short enough to look
 * like rope, summits at similar heights, and no third column in the way.
 */
export function planBridges(world, { seed = 8080, minSpan = 38, maxSpan = 132, target = 11 } = {}) {
  const rand = rng(seed);
  const pillars = world.pillars.filter((p) => p.topY > world.terrainHeight(p.x, p.z) + 36);
  const degree = new Map();
  const spans = [];

  const pairs = [];
  for (let i = 0; i < pillars.length; i++) {
    for (let j = i + 1; j < pillars.length; j++) {
      const a = pillars[i];
      const b = pillars[j];
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (d < minSpan || d > maxSpan) continue;
      if (Math.abs(a.topY - b.topY) > 16) continue;
      pairs.push({ a, b, d, k: rand() });
    }
  }
  // Short, level spans first; the random key only breaks ties.
  pairs.sort((p, q) => p.d + Math.abs(p.a.topY - p.b.topY) * 3 + p.k * 20
    - (q.d + Math.abs(q.a.topY - q.b.topY) * 3 + q.k * 20));

  for (const pair of pairs) {
    if (spans.length >= target) break;
    const { a, b, d } = pair;
    if ((degree.get(a.id) ?? 0) >= 2 || (degree.get(b.id) ?? 0) >= 2) continue;

    const ux = (b.x - a.x) / d;
    const uz = (b.z - a.z) / d;

    // Walk out from each summit to find the rim, so the deck starts on the
    // rock rather than in mid-air or buried inside it.
    const rimOf = (p, sx, sz) => {
      let last = null;
      for (let r = 2; r < p.maxRadius + 6; r += 1) {
        const x = p.x + sx * r;
        const z = p.z + sz * r;
        if (world.surfaceHeight(x, z) > p.topY - 4) last = { x, z, r };
        else break;
      }
      return last;
    };
    const ra = rimOf(a, ux, uz);
    const rb = rimOf(b, -ux, -uz);
    if (!ra || !rb) continue;

    const span = {
      ax: ra.x,
      az: ra.z,
      ay: a.topY - 0.5,
      bx: rb.x,
      bz: rb.z,
      by: b.topY - 0.5,
      sag: 0,
      halfWidth: DECK_HALF,
    };
    const length = Math.hypot(span.bx - span.ax, span.bz - span.az);
    if (length < minSpan * 0.6) continue;
    span.sag = clamp(length * 0.075, 1.2, 7);
    span.length = length;

    // Nothing may stand in the gap: sample the deck and reject if the rock
    // comes up through it.
    let clear = true;
    for (let s = 1; s < 18; s++) {
      const t = s / 18;
      const h = spanHeight(span, t);
      const x = lerp(span.ax, span.bx, t);
      const z = lerp(span.az, span.bz, t);
      if (world.surfaceHeight(x, z) > h - 1.5) {
        clear = false;
        break;
      }
    }
    if (!clear) continue;

    degree.set(a.id, (degree.get(a.id) ?? 0) + 1);
    degree.set(b.id, (degree.get(b.id) ?? 0) + 1);
    spans.push(span);
  }

  return spans;
}

export function buildBridges(world, spans) {
  const group = new THREE.Group();
  group.name = 'bridges';
  const material = new THREE.MeshLambertMaterial({
    vertexColors: true,
    fog: true,
    side: THREE.DoubleSide,
  });

  const meshes = [];
  let triangles = 0;
  for (let i = 0; i < spans.length; i++) {
    const b = new Builder();
    buildSpan(b, spans[i], rng(9100 + i * 37));
    const geo = b.toGeometry();
    triangles += geo.getIndex().count / 3;
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = `bridge-${i}`;
    group.add(mesh);
    meshes.push(mesh);
    world.addSpanDeck(spans[i]);
  }

  return {
    group,
    meshes,
    material,
    spans,
    triangles,
    dispose() {
      material.dispose();
      for (const m of meshes) m.geometry.dispose();
    },
  };
}
