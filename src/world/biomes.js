/**
 * What kind of country you are standing in.
 *
 * The valley used to be forest everywhere, with clearings as the only
 * variation. This lays a second, much coarser field over it: a handful of
 * regions that each change which trees grow, how densely, what the
 * undergrowth is, and what colour the ground is underneath.
 *
 * The regions are built from three low-frequency noise fields rather than
 * from cells, so their borders wander and interlock instead of meeting at
 * straight seams. Claims are resolved in priority order and whatever is left
 * over is forest, which keeps the weights summing to one without a
 * normalisation step that would smear every border equally.
 */

import { fbm, smoothstep } from './noise.js';

export const BIOME = {
  FOREST: 'forest',
  BAMBOO: 'bamboo',
  DEAD: 'dead',
  HEATH: 'heath',
};

/** Order matters: it is the order claims are resolved in. */
export const BIOME_ORDER = [BIOME.DEAD, BIOME.BAMBOO, BIOME.HEATH, BIOME.FOREST];

export function createBiomes(world) {
  const nPlace = world.noise.place;
  const nDetail = world.noise.detail;
  const nBase = world.noise.base;

  /**
   * Weights for each region at a point, summing to 1.
   *
   * @param {number} x
   * @param {number} z
   * @param {number} y  ground height, which gates what can grow
   * @param {object} [out]  reused object, to keep this allocation free
   */
  function weightsAt(x, z, y, out = {}) {
    const fBamboo = fbm(nPlace, x * 0.00058 + 2200, z * 0.00058 - 1400, 3);
    const fDead = fbm(nDetail, x * 0.00051 - 900, z * 0.00051 + 3100, 3);
    const fHeath = fbm(nBase, x * 0.00044 + 700, z * 0.00044 + 2500, 3);

    // Bamboo wants the damp valley floor and will not climb.
    const low = 1 - smoothstep(56, 118, y);
    // Heath takes the dry, exposed shoulders above the treeline proper.
    const high = smoothstep(52, 104, y);

    let dead = smoothstep(0.17, 0.45, fDead);
    let bamboo = smoothstep(0.1, 0.38, fBamboo) * (0.25 + low * 0.75);
    let heath = smoothstep(0.16, 0.44, fHeath) * (0.3 + high * 0.7);

    // Nothing else establishes where the fire went through, and bamboo
    // crowds out heath wherever the two meet. Each claim takes only the
    // room the ones before it left, which makes the four weights a
    // partition of unity by construction. Scaling by the remaining
    // *fraction* instead — (1 - dead) * (1 - bamboo) — looks equivalent and
    // is not: it lets the total reach 1 + bamboo * dead.
    bamboo *= Math.max(0, 1 - dead);
    heath *= Math.max(0, 1 - dead - bamboo);

    out.dead = dead;
    out.bamboo = bamboo;
    out.heath = heath;
    out.forest = Math.max(0, 1 - dead - bamboo - heath);
    return out;
  }

  /**
   * The same field with each region's core sharpened.
   *
   * A raw weight of 0.45 is enough to be the dominant claim and nowhere near
   * enough to look like anything: everything washes back toward forest.
   * Pushing the middle of a region to a full claim and leaving only the
   * borders to blend is what makes a place read as a place. Used for
   * anything that decides *what* goes somewhere — trees, undergrowth,
   * ground colour — while the raw weights stay available for blending.
   */
  function coresAt(x, z, y, out = {}) {
    weightsAt(x, z, y, out);
    out.dead = smoothstep(0.22, 0.66, out.dead);
    out.bamboo = smoothstep(0.24, 0.68, out.bamboo);
    out.heath = smoothstep(0.26, 0.72, out.heath);
    // Sharpening can push two neighbouring claims past one between them.
    const sum = out.dead + out.bamboo + out.heath;
    if (sum > 1) {
      out.dead /= sum;
      out.bamboo /= sum;
      out.heath /= sum;
    }
    out.forest = Math.max(0, 1 - out.dead - out.bamboo - out.heath);
    return out;
  }

  const scratch = {};

  /** The region with the strongest claim here. */
  function dominantAt(x, z, y) {
    const w = weightsAt(x, z, y, scratch);
    let best = BIOME.FOREST;
    let bestW = w.forest;
    for (const name of [BIOME.DEAD, BIOME.BAMBOO, BIOME.HEATH]) {
      if (w[name] > bestW) {
        bestW = w[name];
        best = name;
      }
    }
    return best;
  }

  /**
   * Bake the field into an RGB image for the ground shader: red is burnt
   * ground, green bamboo litter, blue heath. Forest is the absence of all
   * three, so it needs no channel of its own.
   *
   * Deliberately coarse. The field's own features are hundreds of metres
   * across, so a texel every seven metres is already far finer than anything
   * it can resolve, and the shader blends between texels anyway.
   */
  function bake(size, origin, span) {
    const rgba = new Uint8Array(size * size * 4);
    const step = span / size;
    const w = {};
    for (let j = 0; j < size; j++) {
      const z = origin + (j + 0.5) * step;
      for (let i = 0; i < size; i++) {
        const x = origin + (i + 0.5) * step;
        weightsAt(x, z, world.terrainHeight(x, z), w);
        const o = (j * size + i) * 4;
        rgba[o] = Math.round(w.dead * 255);
        rgba[o + 1] = Math.round(w.bamboo * 255);
        rgba[o + 2] = Math.round(w.heath * 255);
        rgba[o + 3] = 255;
      }
    }
    return { data: rgba, size, origin, span };
  }

  return { weightsAt, coresAt, dominantAt, bake };
}
