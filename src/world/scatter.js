/**
 * Where things grow.
 *
 * One jittered grid sweep over the valley, with the cheap rejections first:
 * the density field throws away most candidates before the expensive terrain
 * and column queries are ever reached. That ordering is the difference
 * between a two second load and a twenty second one.
 */

import { clamp, fbm, lerp, smoothstep } from './noise.js';

export function rngFor(seed) {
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

/**
 * Builds the fields that decide what grows where. Returned as closures so the
 * noise generators stay bound to the world's seed.
 */
export function createBiome(world) {
  const nPlace = world.noise.place;
  const nDetail = world.noise.detail;
  const nBase = world.noise.base;

  /** 0 in a clearing, 1 in deep forest. */
  function forestDensity(x, z) {
    const grove = fbm(nPlace, x * 0.00115 + 900, z * 0.00115, 4);
    const glade = fbm(nDetail, x * 0.0085 + 300, z * 0.0085, 2);
    // Most of the valley is wooded; clearings are the exception, not the rule.
    return smoothstep(-0.7, 0.1, grove) * smoothstep(-0.86, -0.05, glade);
  }

  /** 0 bone dry, 1 waterlogged. Drives which species take hold. */
  function moisture(x, z, y) {
    const toWater = Math.min(world.distanceToStream(x, z), Math.max(0, world.distanceToLake(x, z)));
    const near = 1 - smoothstep(14, 220, toWater);
    const low = 1 - smoothstep(30, 150, y);
    return clamp(near * 0.75 + low * 0.45 + fbm(nBase, x * 0.0021, z * 0.0021, 2) * 0.2, 0, 1);
  }

  /** Smoothly varying species preference, so stands cluster by kind. */
  function stand(x, z) {
    return fbm(nPlace, x * 0.0019 - 400, z * 0.0019 + 700, 3) * 0.5 + 0.5;
  }

  return { forestDensity, moisture, stand };
}

/**
 * Sweeps a jittered grid over the valley, calling `visit` for every candidate
 * that survives the standard rejections.
 *
 * @param {object} world
 * @param {object} opts
 * @param {number} opts.step        grid spacing in metres
 * @param {number} opts.seed
 * @param {(c: object) => void} opts.visit
 * @param {(c: object) => boolean} [opts.accept]
 * @param {boolean} [opts.needSlope] compute the local gradient (costs four
 *                                   extra height samples, so opt in)
 */
export function sweep(world, { step, seed, visit, accept, needSlope = true, margin = 70 }) {
  const rand = rngFor(seed);
  const half = world.config.halfSize - margin;
  const jitter = step * 0.9;
  const c = { x: 0, z: 0, y: 0, slope: 0, rand };
  let tested = 0;
  let placed = 0;

  for (let gx = -half; gx <= half; gx += step) {
    for (let gz = -half; gz <= half; gz += step) {
      const x = gx + (rand() - 0.5) * jitter;
      const z = gz + (rand() - 0.5) * jitter;
      tested++;

      c.x = x;
      c.z = z;
      // Cheapest rejections first.
      if (x * x + z * z > half * half) continue;

      const y = world.terrainHeight(x, z);
      // The lakes sit above the river's water line, so ask for the local one.
      if (y < world.waterLevelAt(x, z) + 0.6) continue;
      c.y = y;

      if (needSlope) {
        const e = 2.2;
        const dx = (world.terrainHeight(x + e, z) - world.terrainHeight(x - e, z)) / (2 * e);
        const dz = (world.terrainHeight(x, z + e) - world.terrainHeight(x, z - e)) / (2 * e);
        c.slope = Math.hypot(dx, dz);
      }

      if (accept && !accept(c)) continue;

      // The most expensive test is last: is there a column standing here?
      if (world.surfaceHeight(x, z) > y + 1.6) continue;

      visit(c);
      placed++;
    }
  }
  return { tested, placed };
}

/* ------------------------------------------------------------------ *
 * Forest
 * ------------------------------------------------------------------ */

const SPECIES_HEIGHT = {
  pine: [11, 26],
  broadleaf: [9, 21],
  birch: [8, 17],
  maple: [7, 15],
  spirit: [9, 19],
  snag: [6, 14],
  bamboo: [12, 22],
};

/**
 * Scatters the forest.
 *
 * @returns {Array} placements consumed by Forest
 */
export function scatterForest(world, trails, { quality = 'medium' } = {}) {
  const biome = createBiome(world);
  const regions = world.biomes;
  const ruinSites = world.ruinSites ?? [];
  const step = quality === 'low' ? 7.4 : quality === 'high' ? 4.4 : 5.4;
  const out = [];
  const region = {};

  const stats = sweep(world, {
    step,
    seed: 90210,
    needSlope: true,
    accept: (c) => {
      // Nothing grows on a cliff.
      if (c.slope > 1.5) return false;
      // Never on the spawn point itself. The clearing in the height field
      // only flattens the ground; it does not stop anything growing there,
      // and a bamboo stand reaching the spawn is enough to put a culm
      // exactly where the player appears.
      const dSpawn = Math.hypot(c.x - world.spawn.x, c.z - world.spawn.z);
      if (dSpawn < 8) return false;
      if (dSpawn < 22 && c.rand() > smoothstep(8, 22, dSpawn)) return false;

      // Terraces are worked ground. A paddy under a closed canopy is just
      // a hillside with odd contours.
      const paddy = world.paddyWeight ? world.paddyWeight(c.x, c.z) : 0;
      if (paddy > 0.08 && c.rand() < paddy * 0.97) return false;

      // Keep out of the ruins. Thinning rather than a hard edge, so the
      // forest closes in on a courtyard instead of stopping at a circle.
      if (ruinSites.length) {
        let keep = 1;
        for (const s2 of ruinSites) {
          const dist = Math.hypot(c.x - s2.x, c.z - s2.z);
          keep *= smoothstep(s2.radius * 0.72, s2.radius * 1.5, dist);
          if (keep < 0.02) return false;
        }
        if (c.rand() > keep) return false;
      }

      let d = biome.forestDensity(c.x, c.z);
      // Regions have their own idea of how thick the cover should be: a
      // bamboo grove is thicker than any wood, burnt ground is nearly bare,
      // and heath carries only scattered trees.
      regions.coresAt(c.x, c.z, c.y, region);
      let cover = 1;
      cover = lerp(cover, 1.3, region.bamboo);
      cover = lerp(cover, 0.16, region.dead);
      cover = lerp(cover, 0.26, region.heath);
      d = Math.min(1, d * cover);
      if (d <= 0.02) return false;
      // Trees thin out on steeper ground.
      const slopeFactor = 1 - smoothstep(0.6, 1.5, c.slope) * 0.7;
      // And they do not grow on the path itself.
      const wear = trails.mask.sample(c.x, c.z);
      const clear = 1 - smoothstep(0.62, 0.9, wear);
      c.density = d;
      return c.rand() < d * slopeFactor * clear;
    },
    visit: (c) => {
      const rand = c.rand;
      const m = biome.moisture(c.x, c.z, c.y);
      const s = biome.stand(c.x, c.z);
      regions.coresAt(c.x, c.z, c.y, region);
      const species = pickSpecies(c.y, m, s, rand, region);
      const [lo, hi] = SPECIES_HEIGHT[species];
      // Trees in dense stands race each other upward; isolated ones spread.
      const h = lerp(lo, hi, Math.pow(rand(), 1.45)) * lerp(0.86, 1.14, c.density);
      const tint = 0.82 + rand() * 0.36;
      const warm = species === 'maple' ? 1 : lerp(0.94, 1.06, rand());
      // Burnt country bleaches everything standing in it.
      const ash = 1 - region.dead * 0.3;
      out.push({
        species,
        x: c.x,
        y: c.y - 0.25,
        z: c.z,
        height: h,
        width: h * lerp(0.86, 1.12, rand()),
        rotY: rand() * Math.PI * 2,
        tiltX: (rand() - 0.5) * 0.1 * (1 + c.slope),
        tiltZ: (rand() - 0.5) * 0.1 * (1 + c.slope),
        r: tint * warm * ash,
        g: tint * ash,
        b: tint * lerp(0.9, 1.0, rand()) * ash,
      });
    },
  });

  // The summits of the columns and the floating islands carry their own
  // stunted, wind-bent stands.
  scatterDecks(world, out, quality);

  return { placements: out, tested: stats.tested };
}

/**
 * @param {object} region  biome weights at this point
 */
function pickSpecies(y, moisture, stand, rand, region) {
  // A region with a strong claim overrides the usual moisture and elevation
  // rules — that is the whole point of having regions.
  if (region) {
    const r0 = rand();
    if (r0 < region.bamboo) return rand() < 0.94 ? 'bamboo' : 'broadleaf';
    if (r0 < region.bamboo + region.dead) return rand() < 0.86 ? 'snag' : 'pine';
    if (r0 < region.bamboo + region.dead + region.heath) {
      return rand() < 0.6 ? 'pine' : rand() < 0.7 ? 'birch' : 'snag';
    }
  }
  if (y > 165) return rand() < 0.82 ? 'pine' : 'snag';
  const r = rand();
  if (moisture > 0.62) {
    if (stand > 0.58) return r < 0.82 ? 'broadleaf' : 'maple';
    return r < 0.52 ? 'broadleaf' : r < 0.88 ? 'birch' : 'maple';
  }
  if (moisture < 0.3) {
    return r < 0.74 ? 'pine' : r < 0.9 ? 'snag' : 'birch';
  }
  if (stand > 0.62) return r < 0.64 ? 'pine' : 'broadleaf';
  if (stand < 0.36) return r < 0.55 ? 'birch' : 'broadleaf';
  return r < 0.42 ? 'pine' : r < 0.9 ? 'broadleaf' : 'maple';
}

/** Trees on the flat summits and the floating islands. */
function scatterDecks(world, out, quality) {
  const rand = rngFor(5150);
  const perArea = quality === 'low' ? 0.016 : quality === 'high' ? 0.04 : 0.028;

  const decks = [];
  for (const p of world.pillars) {
    decks.push({
      x: p.x,
      z: p.z,
      y: p.baseY + p.height,
      radiusAt: (th) => world.pillarRadius(p, th, 1),
      exposed: true,
    });
  }
  for (const isl of world.islands) {
    decks.push({
      x: isl.x,
      z: isl.z,
      y: isl.deckY,
      island: isl,
      radiusAt: (th) =>
        isl.radius *
        (1 + isl.lobeA * Math.sin(2 * th + isl.phaseA) + isl.lobeB * Math.sin(3 * th + isl.phaseB)),
      exposed: false,
    });
  }

  for (const deck of decks) {
    const rAvg = deck.radiusAt(0.7);
    const n = Math.max(1, Math.round(Math.PI * rAvg * rAvg * perArea));
    for (let i = 0; i < n; i++) {
      const th = rand() * Math.PI * 2;
      const rMax = deck.radiusAt(th) * 0.84;
      const r = Math.sqrt(rand()) * rMax;
      const x = deck.x + Math.cos(th) * r;
      const z = deck.z + Math.sin(th) * r;
      let y = deck.y;
      if (deck.island) {
        const d = world.islandDeckAt(deck.island, x, z);
        if (d === -Infinity) continue;
        y = d;
      }
      const edge = rMax > 0 ? r / rMax : 0;
      const species = deck.island
        ? rand() < 0.4
          ? 'spirit'
          : rand() < 0.7
            ? 'pine'
            : 'birch'
        : rand() < 0.86
          ? 'pine'
          : 'snag';
      const [lo, hi] = SPECIES_HEIGHT[species];
      // Wind-bent and stunted toward the rim, which is what gives the spires
      // their silhouette — but never so small that it reads as a shrub.
      const h = Math.max(
        2.8,
        lerp(lo * 0.55, hi * 0.6, Math.pow(rand(), 1.4)) * lerp(1, 0.55, edge)
      );
      const tint = 0.84 + rand() * 0.32;
      out.push({
        species,
        x,
        y: y - 0.2,
        z,
        height: h,
        width: h * lerp(0.9, 1.15, rand()),
        rotY: rand() * Math.PI * 2,
        tiltX: (rand() - 0.5) * 0.42 * edge,
        tiltZ: (rand() - 0.5) * 0.42 * edge,
        r: tint,
        g: tint,
        b: tint * 0.97,
      });
    }
  }
}

export { lerp, clamp, smoothstep };
