import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../../src/world/worldgen.js';
import { BIOME } from '../../src/world/biomes.js';

const world = createWorld(20240815);
const b = world.biomes;

/** A spread of points across the valley floor. */
function* samples(n = 900, span = 2800) {
  let s = 12345;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < n; i++) {
    const x = (rand() - 0.5) * span;
    const z = (rand() - 0.5) * span;
    yield { x, z, y: world.terrainHeight(x, z) };
  }
}

test('region weights are a partition of unity', () => {
  const w = {};
  for (const p of samples()) {
    b.weightsAt(p.x, p.z, p.y, w);
    const sum = w.forest + w.bamboo + w.dead + w.heath;
    assert.ok(
      Math.abs(sum - 1) < 1e-9,
      `weights at ${p.x | 0},${p.z | 0} summed to ${sum}`
    );
    for (const k of ['forest', 'bamboo', 'dead', 'heath']) {
      assert.ok(w[k] >= 0 && w[k] <= 1, `${k} was ${w[k]}`);
    }
  }
});

test('sharpened cores are still a partition of unity', () => {
  const w = {};
  for (const p of samples()) {
    b.coresAt(p.x, p.z, p.y, w);
    const sum = w.forest + w.bamboo + w.dead + w.heath;
    assert.ok(Math.abs(sum - 1) < 1e-9, `cores summed to ${sum}`);
    for (const k of ['forest', 'bamboo', 'dead', 'heath']) {
      assert.ok(w[k] >= 0 && w[k] <= 1, `${k} was ${w[k]}`);
    }
  }
});

test('cores commit: a dominant region reads as itself, not as a wash', () => {
  const raw = {};
  const core = {};
  let strong = 0;
  let total = 0;
  for (const p of samples(3000)) {
    b.weightsAt(p.x, p.z, p.y, raw);
    const d = b.dominantAt(p.x, p.z, p.y);
    if (d === BIOME.FOREST) continue;
    total++;
    b.coresAt(p.x, p.z, p.y, core);
    if (core[d] > 0.75) strong++;
  }
  assert.ok(total > 200, 'not enough non-forest ground to judge');
  const share = strong / total;
  assert.ok(share > 0.3, `only ${(share * 100).toFixed(0)}% of region ground commits`);
});

test('every region actually occurs somewhere in the valley', () => {
  const seen = new Set();
  for (const p of samples(4000)) seen.add(b.dominantAt(p.x, p.z, p.y));
  for (const name of Object.values(BIOME)) {
    assert.ok(seen.has(name), `${name} never appears anywhere`);
  }
});

test('forest is still the valley, not one biome among four', () => {
  let forest = 0;
  let total = 0;
  for (const p of samples(3000)) {
    total++;
    if (b.dominantAt(p.x, p.z, p.y) === BIOME.FOREST) forest++;
  }
  const share = forest / total;
  // Varied, but recognisably the same place: a majority forest, with room
  // for the other three to be worth travelling to.
  assert.ok(share > 0.5 && share < 0.85, `forest share was ${share.toFixed(2)}`);
});

test('the field is deterministic for a seed and different across seeds', () => {
  const again = createWorld(20240815);
  const other = createWorld(777);
  let differs = 0;
  for (const p of samples(400)) {
    assert.equal(
      b.dominantAt(p.x, p.z, p.y),
      again.biomes.dominantAt(p.x, p.z, p.y),
      'same seed disagreed with itself'
    );
    if (other.biomes.dominantAt(p.x, p.z, other.terrainHeight(p.x, p.z)) !==
        b.dominantAt(p.x, p.z, p.y)) differs++;
  }
  assert.ok(differs > 40, `only ${differs}/400 points changed with the seed`);
});

test('regions are contiguous country, not noise', () => {
  // Walking 25 m should almost never change which region you are in. If it
  // does, the field is speckled and nothing will read as a place.
  let changes = 0;
  let steps = 0;
  for (const p of samples(300)) {
    const here = b.dominantAt(p.x, p.z, p.y);
    for (const [dx, dz] of [[25, 0], [0, 25], [-25, 0], [0, -25]]) {
      const x = p.x + dx;
      const z = p.z + dz;
      steps++;
      if (b.dominantAt(x, z, world.terrainHeight(x, z)) !== here) changes++;
    }
  }
  const rate = changes / steps;
  assert.ok(rate < 0.12, `region changed on ${(rate * 100).toFixed(1)}% of 25 m steps`);
});

test('bamboo keeps to the valley floor and heath to the heights', () => {
  let bambooY = 0;
  let bambooN = 0;
  let heathY = 0;
  let heathN = 0;
  for (const p of samples(5000)) {
    const d = b.dominantAt(p.x, p.z, p.y);
    if (d === BIOME.BAMBOO) {
      bambooY += p.y;
      bambooN++;
    } else if (d === BIOME.HEATH) {
      heathY += p.y;
      heathN++;
    }
  }
  assert.ok(bambooN > 20 && heathN > 20, 'not enough of either to compare');
  const bambooMean = bambooY / bambooN;
  const heathMean = heathY / heathN;
  assert.ok(
    heathMean > bambooMean,
    `heath sits at ${heathMean.toFixed(1)} m, bamboo at ${bambooMean.toFixed(1)} m`
  );
});
