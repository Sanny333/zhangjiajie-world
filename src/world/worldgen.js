/**
 * Procedural generation of a Zhangjiajie-like landscape.
 *
 * Everything here is pure maths: no three.js, no DOM. The mesh builders and
 * the physics/collision code both consume this module, which guarantees that
 * what you see is exactly what you stand on.
 *
 * Units are metres. The valley floor sits near y = 0; the quartz-sandstone
 * pillars rise 120-300 m above it, as they do in Wulingyuan.
 */

import { createNoise2D, fbm, clamp, lerp, smoothstep, ridged } from './noise.js';
import { createBiomes } from './biomes.js';

export const WORLD = {
  /** Half-extent of the playable square, in metres. */
  halfSize: 1500,
  waterLevel: 1.5,
  /** Rows used when tessellating a pillar vertically. Collision matches this. */
  pillarRows: 44,
  /** Radial segments around a pillar. Also the Nyquist limit on the
   *  angular frequency of any detail baked into the silhouette. */
  pillarSides: 36,
  /** Where the flat summit plateau begins, as a fraction of pillar height. */
  shoulderStart: 0.93,
};

/**
 * The valley's water. Each waterway is a curve expressed as one coordinate as
 * a function of the other, so the distance to it is a single cheap evaluation
 * rather than a search along a polyline — which matters, because the terrain
 * height function is called hundreds of thousands of times while the world is
 * being built.
 */
export const WATERWAYS = [
  {
    name: 'river',
    axis: 'z', // x = fn(z)
    fn: (z) => Math.sin(z * 0.0021) * 230 + Math.sin(z * 0.00072 + 2.1) * 310 + Math.sin(z * 0.0061) * 46,
    halfWidth: 30,
    bank: 150,
    depth: 9.5,
    from: -1460,
    to: 1460,
  },
  {
    name: 'north-brook',
    axis: 'x', // z = fn(x)
    fn: (x) => -620 + Math.sin(x * 0.0043 + 1.2) * 130 + Math.sin(x * 0.011) * 32,
    halfWidth: 9,
    bank: 54,
    depth: 4.5,
    from: -1300,
    to: 420,
  },
  {
    name: 'east-brook',
    axis: 'x',
    fn: (x) => 540 + Math.sin(x * 0.0038 - 0.6) * 150 + Math.sin(x * 0.0092) * 28,
    halfWidth: 8,
    bank: 48,
    depth: 4,
    from: -260,
    to: 1340,
  },
  {
    name: 'west-brook',
    axis: 'z',
    fn: (z) => -820 + Math.sin(z * 0.0047) * 110 + Math.sin(z * 0.013 + 0.8) * 24,
    halfWidth: 7,
    bank: 44,
    depth: 3.6,
    from: -1180,
    to: 260,
  },
];

/**
 * Still water. These are starting suggestions, not final positions: each lake
 * is fitted to the land at world build time (see fitLakes), because a basin
 * dropped onto a hillside spills its contents down the slope.
 */
export const LAKE_TEMPLATES = [
  { name: 'mirror', x: -520, z: 240, radius: 165, depth: 15, search: 520 },
  { name: 'jade', x: 700, z: -620, radius: 120, depth: 12, search: 460 },
  { name: 'cloud', x: -950, z: -820, radius: 92, depth: 9, search: 420 },
  { name: 'reed', x: 380, z: 980, radius: 140, depth: 12, search: 480 },
  { name: 'hidden', x: 1050, z: 500, radius: 78, depth: 8, search: 380 },
  { name: 'upper', x: -220, z: -1120, radius: 104, depth: 10, search: 420 },
  { name: 'tarn', x: 880, z: 1050, radius: 70, depth: 7, search: 360 },
];

/** Distance from a point to a waterway's centre line, or Infinity outside it. */
/**
 * Distance to a waterway's centre line.
 *
 * The run is clamped rather than cut off, so a brook ends in a rounded cap
 * and the field stays continuous past it. The old version returned Infinity
 * the moment you stepped off the end, which is invisible to a caller that
 * only looks within a bank's width — and a one-and-a-half-metre vertical
 * cliff to anything that reads the distance over a wider range, which is
 * exactly what the massif gate does.
 */
export function distanceToWaterway(w, x, z) {
  if (w.axis === 'z') {
    const t = clamp(z, w.from, w.to);
    return Math.hypot(x - w.fn(t), z - t);
  }
  const t = clamp(x, w.from, w.to);
  return Math.hypot(z - w.fn(t), x - t);
}

/** The main river's centre line, kept under its old name for convenience. */
export function streamCenterX(z) {
  return WATERWAYS[0].fn(z);
}

/** Distance to the nearest waterway of any size. */
export function distanceToStream(x, z) {
  let best = Infinity;
  for (let i = 0; i < WATERWAYS.length; i++) {
    const d = distanceToWaterway(WATERWAYS[i], x, z);
    if (d < best) best = d;
  }
  return best;
}

/** Distance to the nearest lake shore; negative inside the lake. */
export function distanceToLake(lakes, x, z) {
  let best = Infinity;
  for (let i = 0; i < lakes.length; i++) {
    const L = lakes[i];
    const dx = x - L.x;
    const dz = z - L.z;
    if (Math.abs(dx) > L.radius * 2.2 || Math.abs(dz) > L.radius * 2.2) continue;
    const d = Math.hypot(dx, dz) - L.radius;
    if (d < best) best = d;
  }
  return best;
}

/**
 * Builds a deterministic world description.
 * @param {number} seed
 */
export function createWorld(seed = 20240815) {
  const nBase = createNoise2D(seed);
  const nDetail = createNoise2D(seed + 101);
  const nRock = createNoise2D(seed + 202);
  const nPlace = createNoise2D(seed + 303);

  /**
   * The land without its lakes: hills, the enclosing rim, the river system
   * and the spawn clearing. Lakes are fitted against this, which is why it
   * has to exist separately from terrainHeight.
   */
  /**
   * Mountain massifs.
   *
   * The valley used to be rolling hills with three hundred metre columns
   * standing out of them, which reads as posts in a field rather than as
   * country: there is nothing between the floor and the needles. This puts
   * real high ground in between.
   *
   * Ridged multifractal, raised to a power so the troughs between ridges
   * pull down rather than merely dipping — that is what makes a range read
   * as ranges instead of as lumps. Gated by a far slower field so the
   * mountains occupy part of the valley, not all of it, and faded out along
   * the waterways and around the spawn clearing so the river, the lakes and
   * the ground the player already knows do not move under them.
   */
  function massifAt(x, z) {
    // A long fade, and not for subtlety: the waterway bed is carved to an
    // absolute level, so any ground that rises near a brook is cut through
    // by a chasm as deep as the ground is high. Keeping the ranges a few
    // hundred metres back from every watercourse is what stops that.
    const away = smoothstep(240, 680, distanceToStream(x, z));
    if (away <= 0) return 0;
    const clear = smoothstep(90, 360, Math.hypot(x - SPAWN.x, z - SPAWN.z));
    if (clear <= 0) return 0;
    const where = smoothstep(0.08, 0.5, fbm(nPlace, x * 0.00061 - 1200, z * 0.00061 + 800, 3));
    if (where <= 0) return 0;
    // Four octaves, not five. The terrain mesh samples every 6.25 m, so a
    // fifth octave puts ridges narrower than two quads into the height
    // field: they cannot be drawn, they alias, and they leave spikes the
    // player can get wedged against.
    const r = ridged(nRock, x * 0.00074 + 500, z * 0.00074 - 300, 4, 2.0, 0.5);
    const ridge = Math.pow(Math.max(0, r - 0.2) / 0.8, 1.55);
    // Shoulders: a second, coarser ridge system lying across the first, so
    // the ranges have spurs instead of running in one direction.
    const spur = ridged(nBase, x * 0.00033 + 90, z * 0.00033 + 410, 3, 2.3, 0.5);
    return (ridge * 0.78 + Math.pow(Math.max(0, spur - 0.3) / 0.7, 1.8) * 0.34) * where * away * clear * 192;
  }

  /**
   * A slot canyon.
   *
   * One sinuous cut across the ranges, narrow at the floor and flaring at
   * the rim, for flying through at speed. The floor is held above the water
   * line rather than cut to a fixed depth: the global water line applies
   * everywhere, so anything below it would read as underwater to the swim
   * logic while having no water surface to swim in.
   */
  const CANYON = {
    // Confined to the stretch where there is enough height to cut into. Run
    // across the whole valley it spends most of its length as an ordinary
    // shallow draw, which reads as a mistake rather than as a canyon.
    from: 180,
    to: 1180,
    fn: (z) =>
      -890 + Math.sin(z * 0.0039) * 165 + Math.sin(z * 0.00118 + 2.1) * 115,
  };

  function canyonCut(x, z, h) {
    const t = clamp(z, CANYON.from, CANYON.to);
    const d = Math.hypot(x - CANYON.fn(t), z - t);
    if (d > 92) return h;
    // Clear of the water and of the ground the player starts on.
    if (distanceToStream(x, z) < 150) return h;
    if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 300) return h;

    // Narrow floor, flaring walls, and benches part way up where the rock
    // is softer — a straight V reads as a ditch rather than as a slot.
    const inner = 1 - smoothstep(9, 26, d);
    const outer = 1 - smoothstep(26, 92, d);
    const bench = (1 - smoothstep(30, 44, d)) * 0.18;
    const cut = inner * 0.78 + outer * 0.22 + bench;
    const floor = Math.max(WORLD.waterLevel + 5, h - 86);
    return lerp(h, floor, clamp(cut, 0, 1) * 0.97);
  }

  /**
   * Terraced paddies.
   *
   * Two hillsides cut into steps. The staircase is smoothed rather than
   * stepped with a floor(): a hard step is a vertical wall, which a height
   * field sampled every six metres cannot draw and a walking player cannot
   * climb. Holding each tread flat and spending the last quarter of the
   * step's height on the riser gives the same banded silhouette from a
   * distance and a slope you can still walk up.
   */
  let PADDIES = null;
  const seatPaddies = () => {
    const out = [];
    const r = createNoise2D(seed + 977);
    // Search for a seat rather than taking the first bearing the seed
    // offers. A terrace centred on a brook is faded out by its own stream
    // gate and silently does nothing.
    for (let i = 0; i < 2; i++) {
      const base = (r(i * 3.1, 7.7) * 0.5 + 0.5) * Math.PI * 2;
      let best = null;
      // Angle and distance both, not angle alone: one ring through the
      // valley rarely crosses a hillside that is clear of water, clear of
      // the spawn, and sloped — and the search quietly finds nothing.
      const RINGS = [0.3, 0.4, 0.5, 0.6, 0.7];
      for (let k = 0; k < 36 * RINGS.length && !best; k++) {
        const a = base + ((k % 36) / 36) * Math.PI * 2;
        const dist = WORLD.halfSize * RINGS[Math.floor(k / 36)];
        const x = Math.cos(a) * dist;
        const z = Math.sin(a) * dist;
        const clearWater = distanceToStream(x, z);
        const clearSpawn = Math.hypot(x - SPAWN.x, z - SPAWN.z);
        if (clearWater < 300 || clearSpawn < 420) continue;
        // Terraces only read as terraces on a slope. Too flat and they are
        // open fields with puddles; too steep and every tread is a ledge.
        const gx = (landHeight(x + 70, z) - landHeight(x - 70, z)) / 140;
        const gz = (landHeight(x, z + 70) - landHeight(x, z - 70)) / 140;
        const grade = Math.hypot(gx, gz);
        if (grade < 0.1 || grade > 0.8) continue;
        let apart = true;
        for (const o of out) if (Math.hypot(o.x - x, o.z - z) < 620) apart = false;
        if (!apart) continue;
        best = { x, z, clearWater, grade };
      }
      if (!best) continue;
      out.push({
        x: best.x,
        z: best.z,
        // Never wider than the clear water around it.
        radius: Math.min(190 + (r(i * 1.7, 9.4) * 0.5 + 0.5) * 90, best.clearWater - 90),
        step: 3.0 + (r(i * 2.9, 4.1) * 0.5 + 0.5) * 1.4,
      });
    }
    return out;
  };

  function paddyWeight(x, z) {
    // Null while the seats are still being chosen: that search calls
    // landHeight, which calls back in here, and the cycle has to stop
    // somewhere.
    if (!PADDIES) return 0;
    let w = 0;
    for (let i = 0; i < PADDIES.length; i++) {
      const p = PADDIES[i];
      const d = Math.hypot(x - p.x, z - p.z);
      if (d > p.radius) continue;
      w = Math.max(w, 1 - smoothstep(p.radius * 0.55, p.radius, d));
    }
    if (w <= 0) return 0;
    // Not over the water, not on the spawn clearing.
    w *= smoothstep(70, 190, distanceToStream(x, z));
    w *= smoothstep(120, 320, Math.hypot(x - SPAWN.x, z - SPAWN.z));
    return w;
  }

  /** Which paddy, if any, governs this point. */
  function paddyAt(x, z) {
    if (!PADDIES) return null;
    for (let i = 0; i < PADDIES.length; i++) {
      const p = PADDIES[i];
      if (Math.hypot(x - p.x, z - p.z) <= p.radius) return p;
    }
    return null;
  }

  function terraceHeight(x, z, h) {
    const w = paddyWeight(x, z);
    if (w <= 0) return h;
    const p = paddyAt(x, z);
    const t = h / p.step;
    const i = Math.floor(t);
    const f = t - i;
    const shaped = (i + smoothstep(0.74, 1.0, f)) * p.step;
    return lerp(h, shaped, w * 0.94);
  }

  function landHeight(x, z) {
    // Rolling hills. The constant matters: fbm is zero-mean, so without it
    // half the valley would sit below the water line and flood.
    let h = 36 + fbm(nBase, x * 0.00085, z * 0.00085, 4) * 24;
    h += fbm(nDetail, x * 0.0042, z * 0.0042, 3) * 8;
    h += fbm(nRock, x * 0.018, z * 0.018, 2) * 1.6;
    h += massifAt(x, z);

    // Lift the far edges so the basin feels enclosed by distant ranges.
    const r = Math.hypot(x, z) / WORLD.halfSize;
    h += smoothstep(0.55, 1.25, r) * 190;

    // --- waterways: a broad river with brooks feeding into it ---------
    for (let i = 0; i < WATERWAYS.length; i++) {
      const w = WATERWAYS[i];
      const d = distanceToWaterway(w, x, z);
      if (d > w.bank * 1.6) continue;
      // The valley floor flattens out into a flood plain near the water...
      //
      const plain = 1 - smoothstep(w.halfWidth, w.bank, d);
      h = lerp(h, h * 0.5 + 8, plain * 0.62);
      // ...and then drops into the channel itself. The bed is an absolute
      // level, so the land either side has to stay low — see the stream
      // fade in massifAt, which is why it reaches so far out.
      const channel = 1 - smoothstep(w.halfWidth * 0.55, w.halfWidth * 1.45, d);
      const bed =
        WORLD.waterLevel - w.depth + fbm(nDetail, x * 0.02, z * 0.02, 2) * 1.3;
      h = lerp(h, bed, channel * 0.95);
    }

    h = canyonCut(x, z, h);
    h = terraceHeight(x, z, h);

    // Flatten a small clearing at the spawn point so the player starts level.
    const ds = Math.hypot(x - SPAWN.x, z - SPAWN.z);
    const pad = 1 - smoothstep(12, 46, ds);
    h = lerp(h, 17.5, pad * 0.85);

    return h;
  }

  const lakes = fitLakes(landHeight, distanceToStream, LAKE_TEMPLATES);

  /** The land as the player finds it: hills, water courses and lakes. */
  function terrainHeight(x, z) {
    let h = landHeight(x, z);

    for (let i = 0; i < lakes.length; i++) {
      const L = lakes[i];
      const dx = x - L.x;
      const dz = z - L.z;
      if (Math.abs(dx) > L.outer || Math.abs(dz) > L.outer) continue;
      const d = Math.hypot(dx, dz);
      if (d > L.outer) continue;

      // Carve the bowl. The profile meets the water line exactly at the
      // nominal radius, so that radius really is the shoreline — with a
      // softer blend the lake quietly ends up a third smaller than it looks.
      const k = Math.min(1, d / L.radius);
      const bed = L.level - L.depth * Math.sqrt(Math.max(0, 1 - k * k));
      const inner = 1 - smoothstep(L.radius * 0.97, L.radius * 1.28, d);
      h = lerp(h, bed, inner);

      // Beyond it, raise the shore clear of the surface so the water cannot
      // appear to run out over the hillside.
      const ring = (1 - smoothstep(L.radius * 1.2, L.outer, d)) * (1 - inner);
      h = lerp(h, Math.max(h, L.level + 1.4), ring);
    }

    return h;
  }

  /** Finite-difference surface normal of the base terrain. */
  function terrainSlope(x, z) {
    const e = 1.5;
    const hL = terrainHeight(x - e, z);
    const hR = terrainHeight(x + e, z);
    const hD = terrainHeight(x, z - e);
    const hU = terrainHeight(x, z + e);
    const dx = (hR - hL) / (2 * e);
    const dz = (hU - hD) / (2 * e);
    return Math.hypot(dx, dz);
  }

  PADDIES = seatPaddies();

  const pillars = generatePillars({ nPlace, nRock, terrainHeight, massifAt, seed, lakes });
  const grid = buildPillarGrid(pillars);
  const islands = generateIslands(seed + 707, pillars);

  /**
   * Radius of a pillar's rock surface at a given angle and normalised height.
   * Periodic in theta by construction (noise is sampled around a circle).
   */
  function pillarRadius(p, theta, t) {
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    const prof = pillarProfile(p, t);

    // Big asymmetric lobes — no pillar is a clean cylinder.
    const lobe =
      1 +
      p.lobeA * Math.sin(2 * theta + p.phaseA) +
      p.lobeB * Math.sin(3 * theta + p.phaseB) +
      p.lobeC * Math.sin(5 * theta + p.phaseC);

    // Buttresses and fluting. Sampling the noise around a circle keeps this
    // periodic in theta; the circle's radius sets the angular frequency, and
    // it is deliberately held below the tessellation's Nyquist limit
    // (pillarSides / 2) so the silhouette never aliases. Finer fluting than
    // this lives in the vertex colours instead, where aliasing is harmless.
    const flute = nRock(p.nx + ct * 2.6, p.nz + st * 2.6 + t * 2.1) * 0.085;
    const buttress = nRock(p.nx * 0.4 - 25 + ct * 1.4, p.nz * 0.4 + st * 1.4 + t * 3.0) * 0.16;

    return p.radius * prof * Math.max(0.1, lobe + flute + buttress);
  }

  /**
   * Radius of the *rendered polygon* at an arbitrary bearing: the chord
   * between the two neighbouring vertex angles. Collision uses this so the
   * surface the physics sees is exactly the surface that is drawn.
   */
  function pillarRadiusFaceted(p, theta, t) {
    const dTheta = (Math.PI * 2) / WORLD.pillarSides;
    const k = Math.floor(theta / dTheta);
    const a = k * dTheta;
    const b = a + dTheta;
    const ra = pillarRadius(p, a, t);
    const rb = pillarRadius(p, b, t);
    // Polar form of the straight line through (ra, a) and (rb, b).
    const den = ra * Math.sin(theta - a) + rb * Math.sin(b - theta);
    if (den < 1e-9) return Math.min(ra, rb);
    return (ra * rb * Math.sin(dTheta)) / den;
  }

  /** Fine fluting used only to shade the rock face. */
  function pillarGrooveDepth(p, theta, t) {
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    return (
      nRock(p.nx + ct * 6.4, p.nz + st * 6.4 + t * 2.4) * 0.6 +
      nRock(p.nx * 1.7 + 40 + ct * 15.0, p.nz * 1.7 + st * 15.0 + t * 5.6) * 0.4
    );
  }

  /**
   * Height of the pillar's outer surface directly above (x, z), or -Infinity
   * when the point lies outside the pillar's footprint.
   *
   * Scans the same rows the mesh is built from and interpolates between them,
   * so collision lines up with the visible silhouette to within a vertex.
   */
  function pillarSurfaceAt(p, x, z) {
    const dx = x - p.x;
    const dz = z - p.z;
    const d = Math.hypot(dx, dz);
    if (d > p.maxRadius) return -Infinity;

    const theta = Math.atan2(dz, dx);
    const rows = WORLD.pillarRows;

    let rPrev = pillarRadiusFaceted(p, theta, 1);
    if (d <= rPrev) return p.baseY + p.height; // standing on the flat summit

    for (let j = rows - 1; j >= 0; j--) {
      const t = j / rows;
      const r = pillarRadiusFaceted(p, theta, t);
      if (r >= d) {
        // Surface crosses distance d between row j and row j+1.
        const tNext = (j + 1) / rows;
        const s = (d - r) / (rPrev - r || 1e-6);
        const tt = lerp(t, tNext, clamp(s, 0, 1));
        return p.baseY + tt * p.height;
      }
      rPrev = r;
    }
    return -Infinity;
  }

  /** Pillars whose footprint could contain (x, z). */
  function pillarsNear(x, z, pad = 0) {
    return queryPillarGrid(grid, x, z, pad);
  }

  /**
   * Topmost walkable surface at (x, z).
   *
   * `fromY` lets floating islands participate: an island only counts as ground
   * when the query already sits at or above its deck, otherwise you would snap
   * up through it from below.
   */
  function surfaceHeight(x, z, fromY = Infinity) {
    let h = terrainHeight(x, z);
    const near = pillarsNear(x, z);
    for (let i = 0; i < near.length; i++) {
      const top = pillarSurfaceAt(near[i], x, z);
      if (top > h) h = top;
    }
    if (fromY !== Infinity) {
      for (let i = 0; i < islands.length; i++) {
        const isl = islands[i];
        const deck = islandDeckAt(isl, x, z);
        if (deck !== -Infinity && deck > h && fromY >= deck - 2.5) h = deck;
      }
      // Bridge decks: a catenary between two summits. Projecting the query
      // onto the span and evaluating the same curve the planks are built
      // from means the floor you stand on and the floor you see are one
      // equation, not two that have to be kept in agreement.
      for (let i = 0; i < spanDecks.length; i++) {
        const s2 = spanDecks[i];
        const t =
          ((x - s2.ax) * s2.dx + (z - s2.az) * s2.dz) / s2.len2;
        if (t < 0 || t > 1) continue;
        const cx = s2.ax + s2.dx * t;
        const cz = s2.az + s2.dz * t;
        if (Math.hypot(x - cx, z - cz) > s2.halfWidth) continue;
        const deck =
          s2.ay + (s2.by - s2.ay) * t - s2.sag * 4 * t * (1 - t);
        if (deck > h && fromY >= deck - 2.5) h = deck;
      }
      // Ruin floors: temple platforms and shrine steps you can stand on.
      // Filled in after the world is built, so this starts empty and stays
      // empty for any caller that never plans ruins.
      for (let i = 0; i < ruinDecks.length; i++) {
        const d = ruinDecks[i];
        const dx = x - d.x;
        const dz = z - d.z;
        if (Math.abs(dx) > d.reach || Math.abs(dz) > d.reach) continue;
        const lx = dx * d.cos + dz * d.sin;
        const lz = -dx * d.sin + dz * d.cos;
        if (Math.abs(lx) > d.halfW || Math.abs(lz) > d.halfD) continue;
        if (d.y > h && fromY >= d.y - 2.5) h = d.y;
      }
    }
    return h;
  }

  /** Walkable ruin floors, registered after the ruins are planned. */
  const ruinDecks = [];
  /** Walkable bridge spans, likewise. */
  const spanDecks = [];

  const world = {
    seed,
    config: WORLD,
    pillars,
    islands,
    lakes,
    landHeight,
    spawn: { ...SPAWN },
    noise: { base: nBase, detail: nDetail, rock: nRock, place: nPlace },
    terrainHeight,
    terrainSlope,
    surfaceHeight,
    pillarRadius,
    pillarRadiusFaceted,
    pillarGrooveDepth,
    pillarProfile,
    pillarSurfaceAt,
    pillarsNear,
    islandDeckAt,
    islandHullRadiusAt(isl, theta, v) {
      return islandHullRadius(isl, theta, v, nRock);
    },
    distanceToStream,
    distanceToLake(x, z) {
      return distanceToLake(lakes, x, z);
    },
    /**
     * Height of the water surface above this point.
     *
     * Lakes sit on terraces well above the river, so a single global water
     * line is not enough: without this, everything that checks "is this spot
     * dry?" happily plants a forest on a lake bed.
     */
    waterLevelAt(x, z) {
      for (let i = 0; i < lakes.length; i++) {
        const L = lakes[i];
        if (Math.hypot(x - L.x, z - L.z) <= L.radius * 1.04) return L.level;
      }
      return WORLD.waterLevel;
    },
    /**
     * Depth of standing water above this point. Zero or less means dry land.
     * This is what swimming, fish and the shoreline effects all key off.
     */
    waterDepthAt(x, z) {
      return this.waterLevelAt(x, z) - terrainHeight(x, z);
    },
    /** True where there is enough water to swim rather than wade. */
    isSwimmable(x, z, minDepth = 1.4) {
      return this.waterDepthAt(x, z) >= minDepth;
    },
    /** Lake whose surface covers this point, if any. */
    lakeAt(x, z) {
      for (let i = 0; i < lakes.length; i++) {
        const L = lakes[i];
        if (Math.hypot(x - L.x, z - L.z) <= L.radius) return L;
      }
      return null;
    },
    /** True when the point is inside the stream's open corridor. */
    inStreamCorridor(x, z, width = 46) {
      return distanceToStream(x, z) < width;
    },
  };

  world.spawn.y = terrainHeight(SPAWN.x, SPAWN.z);
  // Attached after construction: the biome field reads terrainHeight, so it
  // needs the finished world rather than the half-built literal.
  world.biomes = createBiomes(world);

  world.paddies = PADDIES;
  world.paddyWeight = paddyWeight;
  /** The flat tread a point sits on, and how much of a tread it is on. */
  world.paddyTread = (x, z) => {
    const w = paddyWeight(x, z);
    if (w < 0.35) return null;
    const p = paddyAt(x, z);
    const h = terrainHeight(x, z);
    const t = h / p.step;
    const f = t - Math.floor(t);
    // Only the flat part of a tread holds water.
    if (f > 0.62) return null;
    return { level: Math.floor(t) * p.step + p.step * 0.1, weight: w };
  };

  world.ruinDecks = ruinDecks;
  world.spanDecks = spanDecks;
  /** Register a walkable catenary between two points. */
  world.addSpanDeck = (span) => {
    const dx = span.bx - span.ax;
    const dz = span.bz - span.az;
    spanDecks.push({
      ax: span.ax,
      az: span.az,
      ay: span.ay,
      by: span.by,
      dx,
      dz,
      len2: dx * dx + dz * dz || 1,
      sag: span.sag,
      halfWidth: span.halfWidth ?? 1.05,
    });
  };
  /**
   * Register a walkable rectangle. Stored with its own sin/cos and a
   * bounding reach so the per-sample test is three comparisons before any
   * trigonometry.
   */
  world.addRuinDeck = (deck) => {
    ruinDecks.push({
      x: deck.x,
      z: deck.z,
      y: deck.y,
      halfW: deck.halfW,
      halfD: deck.halfD,
      cos: Math.cos(deck.rot),
      sin: Math.sin(deck.rot),
      reach: Math.hypot(deck.halfW, deck.halfD),
    });
  };

  return world;
}

export const SPAWN = { x: 36, y: 0, z: 430 };

/**
 * Settles each lake onto the land.
 *
 * A lake is only believable if its shore is above its surface the whole way
 * round. Rather than bulldozing the hillside to suit a hard-coded water
 * level, this nudges each basin toward the flattest spot nearby, sets its
 * level from the lowest point on its rim, and shrinks it if the ground is
 * still too uneven to hold water.
 */
function fitLakes(landHeight, distToStream, templates) {
  const SAMPLES = 32;
  /** Lowest and highest land height around a circle. */
  function rim(x, z, radius) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < SAMPLES; i++) {
      const a = (i / SAMPLES) * Math.PI * 2;
      const h = landHeight(x + Math.cos(a) * radius, z + Math.sin(a) * radius);
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
    return { lo, hi, spread: hi - lo };
  }

  const out = [];

  for (const t of templates) {
    let radius = t.radius;
    let placed = null;

    for (let attempt = 0; attempt < 4 && !placed; attempt++) {
      let best = null;
      // Sunflower sampling over a disc: an even sweep of candidate basins
      // without the axis bias of a square grid.
      const N = 220;
      const search = t.search ?? 460;
      for (let i = 0; i < N; i++) {
        const k = Math.sqrt((i + 0.5) / N) * search;
        const a = i * 2.39996;
        const x = t.x + Math.cos(a) * k;
        const z = t.z + Math.sin(a) * k;

        if (Math.hypot(x, z) > WORLD.halfSize - radius * 2.4) continue;
        // Keep clear of the river system, and of lakes already placed.
        if (distToStream(x, z) < radius * 1.5 + 70) continue;
        let clash = false;
        for (const o of out) {
          if (Math.hypot(x - o.x, z - o.z) < radius + o.radius + 140) clash = true;
        }
        if (clash) continue;

        const r = rim(x, z, radius * 1.38);
        // The surface has to sit well clear of the river's water line, or the
        // two sheets of water fight over the same ground.
        if (r.lo < WORLD.waterLevel + 6) continue;

        // Flat rim first; a short move from the suggested spot as a tiebreak.
        const score = -r.spread - k * 0.004;
        if (!best || score > best.score) best = { x, z, score, ...r };
      }

      if (best && best.spread <= radius * 0.24) {
        placed = { x: best.x, z: best.z, radius, lo: best.lo };
      } else if (best && attempt === 3) {
        placed = { x: best.x, z: best.z, radius, lo: best.lo };
      } else {
        radius *= 0.78;
      }
    }

    if (!placed) continue; // nowhere in the valley will hold this one

    out.push({
      name: t.name,
      x: placed.x,
      z: placed.z,
      radius: placed.radius,
      // Sit the surface just under the lowest point of the shore.
      level: placed.lo - 1.1,
      depth: Math.max(3.5, t.depth * Math.min(1, placed.radius / t.radius + 0.2)),
      outer: placed.radius * 2.0,
    });
  }
  return out;
}

export function pillarProfile(p, t) {
  const u = clamp(t, 0, 1);
  let f = 1;
  f += 0.72 * p.baseFlare * Math.exp(-u * 6.0); // talus skirt at the foot
  f -= p.taper * u; // overall narrowing
  f -= 0.075 * Math.sin(Math.PI * u) * p.waist; // slight waist
  f += p.capBulge * Math.exp(-((u - p.capAt) * (u - p.capAt)) / 0.0045); // cap flare

  // Rounded shoulder just below the summit, then a flat plateau on top.
  if (u > WORLD.shoulderStart) {
    const s = (u - WORLD.shoulderStart) / (1 - WORLD.shoulderStart);
    f *= 1 - 0.3 * s * s;
  }
  return Math.max(0.08, f);
}

function generatePillars({ nPlace, nRock, terrainHeight, massifAt, seed, lakes }) {
  const pillars = [];
  const rnd = createNoise2D(seed + 55);
  const cell = 104; // nominal spacing between candidate columns
  const half = WORLD.halfSize - 120;
  let id = 0;

  for (let gx = -half; gx <= half; gx += cell) {
    for (let gz = -half; gz <= half; gz += cell) {
      const jx = rnd(gx * 0.07, gz * 0.07);
      const jz = rnd(gx * 0.07 + 31.7, gz * 0.07 - 12.3);
      const x = gx + jx * cell * 0.46;
      const z = gz + jz * cell * 0.46;

      // Density field: dense forests of stone with open glades between them.
      const density = fbm(nPlace, x * 0.0011, z * 0.0011, 3) * 0.5 + 0.5;
      const pick = rnd(x * 0.013 + 7.1, z * 0.013 - 3.4) * 0.5 + 0.5;
      // Columns are what is left when a massif erodes, so they belong on
      // and around the ranges. A handful of outliers still stand alone on
      // the valley floor, which is where they look deliberate rather than
      // scattered.
      const onRange = smoothstep(4, 46, massifAt ? massifAt(x, z) : 60);
      if (pick > density * (0.72 + onRange * 0.9)) continue;

      // Keep the stream corridor and the spawn glade clear.
      if (distanceToStream(x, z) < 52) continue;
      if (distanceToLake(lakes, x, z) < 34) continue;
      if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 74) continue;
      if (Math.hypot(x, z) > WORLD.halfSize - 150) continue;

      const ground = terrainHeight(x, z);
      if (ground < WORLD.waterLevel + 1) continue; // not standing in the brook

      const hr = rnd(x * 0.021 - 5.5, z * 0.021 + 9.9) * 0.5 + 0.5;
      const rr = rnd(x * 0.017 + 18.2, z * 0.017 + 4.4) * 0.5 + 0.5;

      // Columns cluster in height: a few giants, many mid-sized, some stumps.
      // Wulingyuan's quartzite weathers into needles, not stumps — the height
      // to width ratio runs from about 10:1 to over 25:1, so keep them lean.
      const slender = rnd(x * 0.019 + 61, z * 0.019 - 17) * 0.5 + 0.5;
      // Shorter than before: the needles no longer have to carry all of the
      // valley's height on their own.
      const height = lerp(95, 255, Math.pow(hr, 1.3)) * lerp(0.88, 1.16, density);
      const radius = lerp(5.5, 15.5, rr * 0.65 + (1 - slender) * 0.35) * lerp(0.86, 1.12, hr);

      const p = {
        id: id++,
        x,
        z,
        baseY: ground - 14, // sink the foot so it never floats above the ground
        height: height + 14,
        radius,
        taper: lerp(0.12, 0.34, rnd(x * 0.03, z * 0.03) * 0.5 + 0.5),
        baseFlare: lerp(0.22, 0.68, rnd(x * 0.031 + 2, z * 0.031) * 0.5 + 0.5),
        waist: lerp(0.2, 1.0, rnd(x * 0.033, z * 0.033 + 6) * 0.5 + 0.5),
        capBulge: lerp(0.0, 0.17, rnd(x * 0.027 + 11, z * 0.027) * 0.5 + 0.5),
        capAt: lerp(0.62, 0.86, rnd(x * 0.029, z * 0.029 + 14) * 0.5 + 0.5),
        lobeA: rnd(x * 0.05 + 3, z * 0.05) * 0.1,
        lobeB: rnd(x * 0.05, z * 0.05 + 3) * 0.075,
        lobeC: rnd(x * 0.05 + 9, z * 0.05 + 9) * 0.045,
        phaseA: (rnd(x * 0.011, z * 0.011) * 0.5 + 0.5) * Math.PI * 2,
        phaseB: (rnd(x * 0.011 + 5, z * 0.011) * 0.5 + 0.5) * Math.PI * 2,
        phaseC: (rnd(x * 0.011, z * 0.011 + 5) * 0.5 + 0.5) * Math.PI * 2,
        nx: x * 0.021,
        nz: z * 0.021,
      };

      // Conservative bound used to reject distant pillars cheaply. The lobe
      // coefficients are signed, so the worst case uses their magnitudes.
      const lobeSwing = Math.abs(p.lobeA) + Math.abs(p.lobeB) + Math.abs(p.lobeC);
      const NOISE_SWING = 0.30; // flute + buttress amplitude, with headroom
      let maxR = 0;
      for (let j = 0; j <= WORLD.pillarRows; j++) {
        const t = j / WORLD.pillarRows;
        maxR = Math.max(maxR, pillarProfile(p, t) * (1 + lobeSwing + NOISE_SWING));
      }
      p.maxRadius = p.radius * maxR * 1.03;
      p.topY = p.baseY + p.height;

      pillars.push(p);
    }
  }
  return pillars;
}

/* ------------------------------------------------------------------ *
 * Uniform grid over the pillar field, so collision is O(neighbours).
 * ------------------------------------------------------------------ */

const GRID_CELL = 160;
/** Bucket inflation so a padded query never misses a pillar near a cell edge. */
const GRID_MARGIN = 6;

function buildPillarGrid(pillars) {
  const map = new Map();
  for (const p of pillars) {
    const r = p.maxRadius + GRID_MARGIN;
    const i0 = Math.floor((p.x - r) / GRID_CELL);
    const i1 = Math.floor((p.x + r) / GRID_CELL);
    const j0 = Math.floor((p.z - r) / GRID_CELL);
    const j1 = Math.floor((p.z + r) / GRID_CELL);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const key = i + ':' + j;
        let bucket = map.get(key);
        if (!bucket) map.set(key, (bucket = []));
        bucket.push(p);
      }
    }
  }
  return map;
}

function queryPillarGrid(grid, x, z, pad) {
  const i = Math.floor(x / GRID_CELL);
  const j = Math.floor(z / GRID_CELL);
  const bucket = grid.get(i + ':' + j);
  if (!bucket) return EMPTY;
  if (pad <= 0) return bucket;
  const out = [];
  for (const p of bucket) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d <= p.maxRadius + pad) out.push(p);
  }
  return out;
}

const EMPTY = [];

/* ------------------------------------------------------------------ *
 * Floating islands — the surreal note. Flat decks you can land on.
 * ------------------------------------------------------------------ */

function generateIslands(seed, pillars) {
  const rand = createNoise2D(seed);
  const out = [];
  const count = 16;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rand(i * 3.1, 0) * 0.8;
    const dist = 240 + (rand(i * 1.7, 11) * 0.5 + 0.5) * 900;
    const x = Math.cos(a) * dist;
    const z = Math.sin(a) * dist;
    const radius = lerp(22, 62, rand(i * 2.3, 5) * 0.5 + 0.5);
    const deckY = lerp(210, 420, rand(i * 0.9, 17) * 0.5 + 0.5);
    out.push({
      id: i,
      x,
      z,
      deckY,
      radius,
      depth: radius * lerp(1.1, 2.2, rand(i * 4.1, 2) * 0.5 + 0.5),
      lobeA: rand(i * 5.1, 1) * 0.16,
      lobeB: rand(i * 5.1, 7) * 0.1,
      phaseA: (rand(i, 3) * 0.5 + 0.5) * Math.PI * 2,
      phaseB: (rand(i, 9) * 0.5 + 0.5) * Math.PI * 2,
      maxRadius: radius * 1.35,
    });
  }
  return out;
}

/** Vertical shape of the island keel: v = 0 at the deck rim, 1 at the tip. */
export const ISLAND_KEEL_EXP = 1.45;

export function islandYAt(isl, v) {
  return isl.deckY - isl.depth * Math.pow(v, ISLAND_KEEL_EXP);
}

/** Inverse of islandYAt. Returns > 1 below the tip, < 0 above the deck. */
export function islandVAt(isl, y) {
  const d = (isl.deckY - y) / isl.depth;
  return d <= 0 ? d : Math.pow(d, 1 / ISLAND_KEEL_EXP);
}

/**
 * Radius of the island's rock hull. The mesh builder and the flight collision
 * both call this, so you never clip through a keel you can see.
 */
export function islandHullRadius(isl, theta, v, noise) {
  const base = islandRadius(isl, theta);
  const shape = Math.pow(Math.cos(Math.min(1, Math.max(0, v)) * Math.PI * 0.5), 0.72);
  const rough =
    1 +
    noise(isl.x * 0.01 + Math.cos(theta) * 2.2, isl.z * 0.01 + Math.sin(theta) * 2.2 + v * 3.1) *
      0.16;
  return base * shape * rough;
}

/** Island deck radius at a given bearing. */
export function islandRadius(isl, theta) {
  return (
    isl.radius *
    (1 + isl.lobeA * Math.sin(2 * theta + isl.phaseA) + isl.lobeB * Math.sin(3 * theta + isl.phaseB))
  );
}

/** Deck height above (x, z), or -Infinity when outside the island. */
export function islandDeckAt(isl, x, z) {
  const dx = x - isl.x;
  const dz = z - isl.z;
  const d = Math.hypot(dx, dz);
  if (d > isl.maxRadius) return -Infinity;
  const r = islandRadius(isl, Math.atan2(dz, dx));
  if (d > r) return -Infinity;
  // Gently domed deck so it reads as soil rather than a disc.
  return isl.deckY + Math.cos((d / r) * Math.PI * 0.5) * 2.2;
}
