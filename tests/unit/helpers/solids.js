/**
 * The boulders and fallen timber, scattered without building any meshes.
 *
 * buildUndergrowth needs a canvas for its texture atlas, which the unit tests
 * do not have — so this reproduces just the placement rules for the two kinds
 * of scenery that are solid.
 */
import { sweep } from '../../../src/world/scatter.js';
import { lerp, smoothstep } from '../../../src/world/noise.js';

export function buildUndergrowthSolids(world, trails) {
  const boulders = [];
  const logs = [];

  sweep(world, {
    step: 6.2,
    seed: 31415,
    needSlope: true,
    accept: (c) => c.slope < 1.7,
    visit: (c) => {
      const rand = c.rand;
      const { x, y, z, slope } = c;
      const onPath = smoothstep(0.52, 0.76, trails.mask.sample(x, z));
      if (rand() < (0.07 + slope * 0.12) * (1 - onPath)) {
        boulders.push({
          x,
          y: y - lerp(0.3, 1.4, rand()),
          z,
          s: lerp(0.9, 4.6, Math.pow(rand(), 2)),
          sx: lerp(0.8, 1.4, rand()),
          sz: lerp(0.8, 1.4, rand()),
          rotY: rand() * Math.PI * 2,
        });
      }
      if (rand() < 0.03 * (1 - onPath)) {
        logs.push({ x, y: y + 0.12, z, s: lerp(2.5, 7, rand()), rotY: rand() * Math.PI * 2 });
      }
    },
  });

  return { boulders, logs };
}
