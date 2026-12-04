/**
 * Footpaths through the forest.
 *
 * Trails are grown by a walker that steers toward its destination while
 * preferring gentle ground, which is how real paths form — they contour
 * around a slope rather than climbing straight up it.
 *
 * The result is rasterised into a distance field. Storing distance rather
 * than coverage means the shader can threshold it at any width and still get
 * a crisp edge, so a 1.8 m texel grid can carry a 3 m path.
 *
 * Pure maths and typed arrays: no canvas, so the same code runs in tests.
 */

import { clamp, smoothstep } from './noise.js';

/** Metres at which the field saturates. Also the widest possible verge. */
export const TRAIL_REACH = 18;

/**
 * The steepest ground a path is allowed to cross, as a gradient.
 *
 * This is a hard constraint, not a preference. Scoring steepness and taking
 * the best of several candidates still walks a path over a cliff when every
 * candidate is bad — which is how the network ended up with a 386% drop
 * thirty metres from where the player starts.
 */
const MAX_GRADE = 0.5;

/** Paths keep this far clear of the spawn clearing. */
const SPAWN_EXCLUSION = 130;

const GRID = 2048;

function rng(seed) {
  let s = (seed >>> 0) || 7;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/**
 * Walks from `a` to `b`, choosing at each step the heading that best trades
 * progress against effort.
 */
function walk(world, a, b, rand, { step = 11, maxSteps = 520 } = {}) {
  const pts = [{ x: a.x, z: a.z }];
  let px = a.x;
  let pz = a.z;
  const waterLevel = world.config.waterLevel;

  for (let i = 0; i < maxSteps; i++) {
    const dist = Math.hypot(b.x - px, b.z - pz);
    if (dist < step * 1.6) break;

    const toB = Math.atan2(b.z - pz, b.x - px);
    const here = world.terrainHeight(px, pz);
    let best = null;
    let bestScore = -Infinity;

    // A wider fan than the obvious one: a path has to be able to turn right
    // round and contour along a hillside rather than take it head on.
    for (let k = -7; k <= 7; k++) {
      const ang = toB + k * 0.26 + (rand() - 0.5) * 0.12;
      const nx = px + Math.cos(ang) * step;
      const nz = pz + Math.sin(ang) * step;
      if (Math.hypot(nx, nz) > world.config.halfSize - 60) continue;

      const h = world.terrainHeight(nx, nz);
      const grade = Math.abs(h - here) / step;

      // Hard constraints: no cliffs, no water, no rock, no spawn clearing.
      if (grade > MAX_GRADE) continue;
      if (h < waterLevel + 1.2) continue;
      if (world.surfaceHeight(nx, nz) > h + 2.5) continue;
      if (world.distanceToLake(nx, nz) < 4) continue;
      if (Math.hypot(nx - world.spawn.x, nz - world.spawn.z) < SPAWN_EXCLUSION) continue;

      // Among what is left, prefer gentle ground and a straight line.
      let score = -Math.abs(k) * 0.3 - grade * 14;
      // A gentle pull toward the destination keeps it from meandering forever.
      score -= Math.hypot(b.x - nx, b.z - nz) * 0.004;

      if (score > bestScore) {
        bestScore = score;
        best = { x: nx, z: nz };
      }
    }

    // Every heading was rejected: a cliff or the water has boxed us in. Stop
    // here rather than teleporting the path through it.
    if (!best) break;
    px = best.x;
    pz = best.z;
    pts.push({ x: px, z: pz });
  }

  // Only close onto the destination if we actually got there.
  if (Math.hypot(b.x - px, b.z - pz) < step * 2.2) pts.push({ x: b.x, z: b.z });
  return smoothPath(pts);
}

/** Three passes of a moving average, endpoints pinned. Paths are not polylines
 *  in the real world; walkers cut corners. */
function smoothPath(pts) {
  if (pts.length < 4) return pts;
  let cur = pts;
  for (let pass = 0; pass < 3; pass++) {
    const next = [cur[0]];
    for (let i = 1; i < cur.length - 1; i++) {
      next.push({
        x: (cur[i - 1].x + cur[i].x * 2 + cur[i + 1].x) / 4,
        z: (cur[i - 1].z + cur[i].z * 2 + cur[i + 1].z) / 4,
      });
    }
    next.push(cur[cur.length - 1]);
    cur = next;
  }
  return cur;
}

/** Points worth walking to: the spawn glade, lake shores, notable columns. */
function pickWaypoints(world) {
  // Deliberately not the spawn clearing. The ground immediately around it is
  // broken, and a path that starts under the player's feet and runs straight
  // off a drop is the first thing they see.
  const out = [];

  for (const L of world.lakes) {
    // Stand on the shore, on the side facing the middle of the valley.
    const a = Math.atan2(-L.z, -L.x);
    out.push({
      x: L.x + Math.cos(a) * L.radius * 1.3,
      z: L.z + Math.sin(a) * L.radius * 1.3,
      kind: 'lake',
    });
  }

  // The feet of a few of the tallest columns.
  const tall = world.pillars
    .slice()
    .sort((p, q) => q.height - p.height)
    .slice(0, 16);
  for (let i = 0; i < tall.length; i += 3) {
    const p = tall[i];
    const a = p.phaseA;
    out.push({
      x: p.x + Math.cos(a) * (p.maxRadius + 26),
      z: p.z + Math.sin(a) * (p.maxRadius + 26),
      kind: 'column',
    });
  }

  // A waypoint has to be somewhere a walker could actually stand.
  return out.filter((w) => {
    if (Math.hypot(w.x, w.z) > world.config.halfSize - 120) return false;
    if (Math.hypot(w.x - world.spawn.x, w.z - world.spawn.z) < SPAWN_EXCLUSION + 40) return false;
    const h = world.terrainHeight(w.x, w.z);
    if (h < world.config.waterLevel + 2) return false;
    if (world.surfaceHeight(w.x, w.z) > h + 2) return false; // inside a column
    if (world.terrainSlope(w.x, w.z) > 1.1) return false;
    return true;
  });
}

/**
 * Builds the path network and rasterises it into a distance field.
 * @returns {{paths: Array, mask: object, length: number}}
 */
export function buildTrails(world, seed = 4242) {
  const rand = rng(seed);
  const waypoints = pickWaypoints(world);

  // Order them around the valley and join them into a ring, so the network
  // reads as a circuit you can follow rather than a star burst.
  const ring = waypoints.sort((a, b) => Math.atan2(a.z, a.x) - Math.atan2(b.z, b.x));

  const links = [];
  for (let i = 0; i < ring.length; i++) {
    links.push([ring[i], ring[(i + 1) % ring.length]]);
  }
  // A couple of chords across the middle so the network is not just a loop.
  for (let i = 0; i < ring.length; i += 4) {
    const j = (i + Math.floor(ring.length / 2)) % ring.length;
    links.push([ring[i], ring[j]]);
  }

  const paths = [];
  let length = 0;
  for (const [a, b] of links) {
    // Smoothing cuts corners, and a corner cut across a slope can be steeper
    // than anything the walker agreed to — so the result is re-checked and
    // broken apart wherever it turns out not to be walkable after all.
    for (const run of splitUnwalkable(world, trimPath(world, walk(world, a, b, rand)))) {
      let runLength = 0;
      for (let i = 1; i < run.length; i++) {
        runLength += Math.hypot(run[i].x - run[i - 1].x, run[i].z - run[i - 1].z);
      }
      if (runLength < 45) continue;
      paths.push({ points: run, width: 1.6 + rand() * 1.4 });
      length += runLength;
    }
  }

  const mask = rasterise(world, paths);
  return { paths, mask, length, waypoints };
}

/**
 * Breaks a path wherever a segment is too steep, too wet or inside rock,
 * returning only the walkable runs.
 */
function splitUnwalkable(world, pts) {
  const runs = [];
  let current = [];
  const standable = (q) => {
    const h = world.terrainHeight(q.x, q.z);
    return (
      h > world.config.waterLevel + 0.6 &&
      world.surfaceHeight(q.x, q.z) <= h + 2.5 &&
      Math.hypot(q.x - world.spawn.x, q.z - world.spawn.z) >= SPAWN_EXCLUSION
    );
  };

  for (let i = 0; i < pts.length; i++) {
    const q = pts[i];
    let walkable = standable(q);
    if (walkable && current.length > 0) {
      const prev = current[current.length - 1];
      const run = Math.hypot(q.x - prev.x, q.z - prev.z);
      if (run > 0.3) {
        const rise = Math.abs(world.terrainHeight(q.x, q.z) - world.terrainHeight(prev.x, prev.z));
        if (rise / run > MAX_GRADE) walkable = false;
      }
    }
    if (walkable) {
      current.push(q);
    } else {
      if (current.length > 2) runs.push(current);
      current = [];
    }
  }
  if (current.length > 2) runs.push(current);
  return runs;
}

/** Drops any leading or trailing points that ended up in water or in rock. */
function trimPath(world, pts) {
  const ok = (q) => {
    const h = world.terrainHeight(q.x, q.z);
    return h > world.config.waterLevel + 0.6 && world.surfaceHeight(q.x, q.z) <= h + 2.5;
  };
  let a = 0;
  let b = pts.length - 1;
  while (a < b && !ok(pts[a])) a++;
  while (b > a && !ok(pts[b])) b--;
  return pts.slice(a, b + 1);
}

/* ------------------------------------------------------------------ *
 * Distance field
 * ------------------------------------------------------------------ */

function rasterise(world, paths) {
  const span = world.config.halfSize * 2 + 400;
  const origin = -span / 2;
  const scale = GRID / span; // texels per metre
  const data = new Uint8Array(GRID * GRID); // 0 = far from any path

  const reachTexels = TRAIL_REACH * scale;

  for (const path of paths) {
    const pts = path.points;
    for (let i = 1; i < pts.length; i++) {
      const ax = (pts[i - 1].x - origin) * scale;
      const az = (pts[i - 1].z - origin) * scale;
      const bx = (pts[i].x - origin) * scale;
      const bz = (pts[i].z - origin) * scale;

      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - reachTexels));
      const x1 = Math.min(GRID - 1, Math.ceil(Math.max(ax, bx) + reachTexels));
      const z0 = Math.max(0, Math.floor(Math.min(az, bz) - reachTexels));
      const z1 = Math.min(GRID - 1, Math.ceil(Math.max(az, bz) + reachTexels));

      const ex = bx - ax;
      const ez = bz - az;
      const len2 = ex * ex + ez * ez || 1e-6;

      for (let gz = z0; gz <= z1; gz++) {
        const row = gz * GRID;
        for (let gx = x0; gx <= x1; gx++) {
          const px = gx + 0.5 - ax;
          const pz = gz + 0.5 - az;
          let t = (px * ex + pz * ez) / len2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const dx = px - ex * t;
          const dz = pz - ez * t;
          const d = Math.sqrt(dx * dx + dz * dz) / scale; // metres
          if (d >= TRAIL_REACH) continue;
          // Store proximity: 255 on the centre line, 0 at the reach.
          const v = (1 - d / TRAIL_REACH) * 255;
          const idx = row + gx;
          if (v > data[idx]) data[idx] = v;
        }
      }
    }
  }

  return {
    size: GRID,
    span,
    origin,
    data,
    /** Proximity to the nearest path, 0 (far) to 1 (on the centre line). */
    sample(x, z) {
      const gx = (x - origin) * scale;
      const gz = (z - origin) * scale;
      if (gx < 0 || gz < 0 || gx >= GRID - 1 || gz >= GRID - 1) return 0;
      const ix = Math.floor(gx);
      const iz = Math.floor(gz);
      const fx = gx - ix;
      const fz = gz - iz;
      const i00 = iz * GRID + ix;
      const a = data[i00];
      const b = data[i00 + 1];
      const c = data[i00 + GRID];
      const d = data[i00 + GRID + 1];
      const top = a + (b - a) * fx;
      const bot = c + (d - c) * fx;
      return (top + (bot - top) * fz) / 255;
    },
    /** Metres to the nearest path, saturating at TRAIL_REACH. */
    distance(x, z) {
      return (1 - this.sample(x, z)) * TRAIL_REACH;
    },
    /** How worn the ground is: 1 on the path, 0 off it. */
    wear(x, z, width = 2.2) {
      const d = this.distance(x, z);
      return 1 - smoothstep(width, width + 2.6, d);
    },
  };
}

export { clamp, smoothstep, GRID };
