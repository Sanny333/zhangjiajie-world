import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, WORLD } from '../../src/world/worldgen.js';
import { buildTrails, TRAIL_REACH } from '../../src/world/trails.js';
import { buildTree, SPECIES } from '../../src/world/tree.js';
import { tileRect, TILE } from '../../src/world/treeAtlas.js';
import { scatterForest, createBiome } from '../../src/world/scatter.js';

const world = createWorld();
const trails = buildTrails(world);

/* ------------------------------------------------------------------ *
 * Lakes
 * ------------------------------------------------------------------ */

test('every lake holds its water', () => {
  assert.ok(world.lakes.length >= 5, `only ${world.lakes.length} lakes`);

  for (const L of world.lakes) {
    // A bed below the surface, or it is not a lake.
    const bed = world.terrainHeight(L.x, L.z);
    assert.ok(L.level - bed > 2, `${L.name} is only ${(L.level - bed).toFixed(1)} m deep`);

    // And a shore above it, all the way round, or it would run out.
    let spilling = 0;
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const h = world.terrainHeight(L.x + Math.cos(a) * L.radius * 1.12, L.z + Math.sin(a) * L.radius * 1.12);
      if (h < L.level) spilling++;
    }
    assert.ok(spilling <= 4, `${L.name} spills at ${spilling}/72 points on its shore`);

    // Lakes sit on terraces above the river, not in it.
    assert.ok(L.level > WORLD.waterLevel + 3, `${L.name} sits at the river's level`);
  }
});

test('lakes do not overlap each other or the river', () => {
  for (let i = 0; i < world.lakes.length; i++) {
    const a = world.lakes[i];
    assert.ok(
      world.distanceToStream(a.x, a.z) > a.radius,
      `${a.name} overlaps a watercourse`
    );
    for (let j = i + 1; j < world.lakes.length; j++) {
      const b = world.lakes[j];
      const gap = Math.hypot(a.x - b.x, a.z - b.z) - a.radius - b.radius;
      assert.ok(gap > 0, `${a.name} and ${b.name} overlap`);
    }
  }
});

test('the river system reaches across the valley', () => {
  // Walk the main river and confirm there is water along its whole length.
  let wet = 0;
  let n = 0;
  for (let z = -1300; z <= 1300; z += 25) {
    const x = world.distanceToStream(0, z) === Infinity ? 0 : 0;
    void x;
    // Find the channel by scanning across it.
    let deepest = Infinity;
    for (let dx = -400; dx <= 400; dx += 5) {
      const h = world.terrainHeight(dx, z);
      if (h < deepest) deepest = h;
    }
    n++;
    if (deepest < WORLD.waterLevel) wet++;
  }
  assert.ok(wet / n > 0.85, `the river runs dry over ${(100 - (wet / n) * 100).toFixed(0)}% of its length`);
});

/* ------------------------------------------------------------------ *
 * Trails
 * ------------------------------------------------------------------ */

test('the trail network is walkable', () => {
  assert.ok(trails.paths.length >= 8, `only ${trails.paths.length} paths`);
  assert.ok(trails.length > 3000, `only ${(trails.length / 1000).toFixed(1)} km of path`);

  let points = 0;
  let wet = 0;
  let inRock = 0;
  let steep = 0;
  let segments = 0;
  let worstGrade = 0;
  let worstAt = null;

  for (const path of trails.paths) {
    for (const p of path.points) {
      points++;
      const h = world.terrainHeight(p.x, p.z);
      if (h < WORLD.waterLevel + 0.4) wet++;
      if (world.surfaceHeight(p.x, p.z) > h + 2.5) inRock++;
    }
    for (let i = 1; i < path.points.length; i++) {
      const a = path.points[i - 1];
      const b = path.points[i];
      const run = Math.hypot(b.x - a.x, b.z - a.z);
      if (run < 0.5) continue;
      segments++;
      const rise = Math.abs(world.terrainHeight(b.x, b.z) - world.terrainHeight(a.x, a.z));
      const grade = rise / run;
      if (grade > 0.45) steep++;
      if (grade > worstGrade) {
        worstGrade = grade;
        worstAt = `${a.x.toFixed(0)}, ${a.z.toFixed(0)}`;
      }
    }
  }

  assert.ok(points > 200, `only ${points} path points`);
  assert.equal(wet, 0, `${wet} path points are in water`);
  assert.equal(inRock, 0, `${inRock} path points are inside rock`);
  // A path is a path because you can walk it. Not "mostly" — every step.
  assert.ok(
    worstGrade < 0.55,
    `a path climbs at ${(worstGrade * 100).toFixed(0)}% near ${worstAt}`
  );
  assert.ok(steep / segments < 0.01, `${steep} of ${segments} path segments are near-cliffs`);
});

test('no path runs through the clearing the player starts in', () => {
  // The first thing a new player sees should not be a track heading over a
  // drop. The network simply keeps away from the spawn glade.
  let nearest = Infinity;
  for (const path of trails.paths) {
    for (const p of path.points) {
      nearest = Math.min(nearest, Math.hypot(p.x - world.spawn.x, p.z - world.spawn.z));
    }
  }
  assert.ok(nearest > 100, `a path comes within ${nearest.toFixed(0)} m of the spawn point`);
  assert.ok(nearest < 600, `the nearest path is ${nearest.toFixed(0)} m away — too far to find`);
  assert.ok(trails.mask.sample(world.spawn.x, world.spawn.z) < 0.05, 'the spawn clearing is paved');
});

test('the trail mask is a distance field that falls off correctly', () => {
  const path = trails.paths[1];
  const p = path.points[Math.floor(path.points.length / 2)];

  // Walking directly away from a path point, proximity must never rise.
  // (Sampled along the path's own normal so we do not wander onto a
  // neighbouring path, which the network has plenty of.)
  const a = path.points[Math.floor(path.points.length / 2) - 1];
  const b = path.points[Math.floor(path.points.length / 2) + 1];
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const nx = -(b.z - a.z) / len;
  const nz = (b.x - a.x) / len;

  let previous = trails.mask.sample(p.x, p.z);
  assert.ok(previous > 0.8, `proximity on the path is only ${previous.toFixed(2)}`);
  for (let d = 1; d <= TRAIL_REACH; d += 1) {
    const v = trails.mask.sample(p.x + nx * d, p.z + nz * d);
    assert.ok(v <= previous + 1e-6, `proximity rose from ${previous.toFixed(3)} to ${v.toFixed(3)} at ${d} m`);
    previous = v;
  }
  assert.ok(previous < 0.2, `still ${previous.toFixed(2)} at ${TRAIL_REACH} m from the path`);
});

test('trails cover only a sliver of the valley', () => {
  let on = 0;
  const n = 40000;
  for (let i = 0; i < n; i++) {
    const x = Math.random() * 2800 - 1400;
    const z = Math.random() * 2800 - 1400;
    if (trails.mask.sample(x, z) > 0.8) on++;
  }
  const pct = (on / n) * 100;
  assert.ok(pct > 0.05 && pct < 4, `paths cover ${pct.toFixed(2)}% of the valley`);
});

test('the same world always grows the same paths', () => {
  const again = buildTrails(createWorld());
  assert.equal(again.paths.length, trails.paths.length);
  assert.equal(again.length.toFixed(3), trails.length.toFixed(3));
});

/* ------------------------------------------------------------------ *
 * Trees
 * ------------------------------------------------------------------ */

test('every species builds at every level of detail', () => {
  for (const [name, spec] of Object.entries(SPECIES)) {
    let previous = Infinity;
    for (let lod = 0; lod < 3; lod++) {
      const g = buildTree(spec, lod, 1013 + lod * 97);
      const tris = g.index.count / 3;

      assert.ok(tris > 20, `${name} L${lod} has only ${tris} triangles`);
      assert.ok(tris < previous, `${name} L${lod} is not cheaper than L${lod - 1}`);
      previous = tris;

      for (const attr of ['position', 'normal', 'uv', 'color', 'foliage']) {
        assert.ok(g.attributes[attr], `${name} L${lod} is missing ${attr}`);
      }
      assert.ok(
        g.attributes.position.array.every(Number.isFinite),
        `${name} L${lod} has non-finite vertices`
      );

      // Normalised: exactly one unit tall, rooted at the origin.
      g.computeBoundingBox();
      const bb = g.boundingBox;
      assert.ok(Math.abs(bb.max.y - bb.min.y - 1) < 1e-4, `${name} L${lod} is not 1 unit tall`);
      assert.ok(Math.abs(bb.min.y) < 1e-4, `${name} L${lod} does not sit on the ground`);
      // A tree is taller than it is wide, or it is a bush.
      assert.ok(bb.max.x - bb.min.x < 2.2, `${name} L${lod} is implausibly broad`);
    }
  }
});

test('tree geometry is deterministic', () => {
  const a = buildTree(SPECIES.broadleaf, 0, 4242);
  const b = buildTree(SPECIES.broadleaf, 0, 4242);
  assert.equal(a.attributes.position.count, b.attributes.position.count);
  assert.deepEqual(
    Array.from(a.attributes.position.array.slice(0, 600)),
    Array.from(b.attributes.position.array.slice(0, 600))
  );
});

test('tree UVs stay inside their atlas tiles', () => {
  for (const [name, spec] of Object.entries(SPECIES)) {
    const g = buildTree(spec, 0, 7);
    const uv = g.attributes.uv.array;
    const bark = tileRect(spec.bark);
    const leaf = tileRect(spec.foliage.tile);
    for (let i = 0; i < uv.length; i += 2) {
      const u = uv[i];
      const v = uv[i + 1];
      const inBark = u >= bark.u0 - 1e-6 && u <= bark.u1 + 1e-6 && v >= bark.v0 - 1e-6 && v <= bark.v1 + 1e-6;
      const inLeaf = u >= leaf.u0 - 1e-6 && u <= leaf.u1 + 1e-6 && v >= leaf.v0 - 1e-6 && v <= leaf.v1 + 1e-6;
      assert.ok(inBark || inLeaf, `${name} has a UV outside its tiles: ${u}, ${v}`);
    }
  }
});

test('the atlas tiles never overlap', () => {
  const rects = Object.values(TILE).map((i) => ({ i, ...tileRect(i) }));
  for (let a = 0; a < rects.length; a++) {
    for (let b = a + 1; b < rects.length; b++) {
      const overlap =
        rects[a].u0 < rects[b].u1 &&
        rects[b].u0 < rects[a].u1 &&
        rects[a].v0 < rects[b].v1 &&
        rects[b].v0 < rects[a].v1;
      assert.ok(!overlap, `atlas tiles ${rects[a].i} and ${rects[b].i} overlap`);
    }
  }
});

/* ------------------------------------------------------------------ *
 * The forest
 * ------------------------------------------------------------------ */

test('the forest is large, varied, and in sensible places', () => {
  const { placements } = scatterForest(world, trails, { quality: 'medium' });
  assert.ok(placements.length > 40000, `only ${placements.length} trees`);

  const species = new Set();
  let underwater = 0;
  let inRock = 0;
  let onPath = 0;
  let badHeight = 0;

  for (const p of placements) {
    species.add(p.species);
    if (p.y < WORLD.waterLevel - 0.5) underwater++;
    if (p.height < 2 || p.height > 40) badHeight++;
    assert.ok(Number.isFinite(p.x + p.y + p.z + p.height), 'non-finite placement');
  }

  // The expensive checks on a sample.
  for (let i = 0; i < placements.length; i += 29) {
    const p = placements[i];
    // Trees on summits and islands legitimately stand above the terrain.
    const ground = world.terrainHeight(p.x, p.z);
    if (Math.abs(p.y - ground) < 3 && world.surfaceHeight(p.x, p.z) > ground + 1.6) inRock++;
    if (trails.mask.sample(p.x, p.z) > 0.92) onPath++;
  }

  assert.equal(species.size, Object.keys(SPECIES).length, `only ${species.size} species used`);
  assert.equal(underwater, 0, `${underwater} trees are underwater`);
  assert.equal(badHeight, 0, `${badHeight} trees have an implausible height`);
  assert.equal(inRock, 0, `${inRock} trees are growing inside a column`);
  assert.ok(onPath < 12, `${onPath} sampled trees are standing on a path`);
});

test('nothing grows on a lake bed', () => {
  // The lakes sit on terraces well above the river, so a single global water
  // line is not enough to keep the forest out of them.
  const { placements } = scatterForest(world, trails, { quality: 'medium' });
  let drowned = 0;
  for (const p of placements) {
    const L = world.lakeAt(p.x, p.z);
    if (L && p.y < L.level) drowned++;
  }
  assert.equal(drowned, 0, `${drowned} trees are standing in a lake`);

  // And the water level query itself must agree with the lakes.
  for (const L of world.lakes) {
    assert.equal(world.waterLevelAt(L.x, L.z), L.level, `${L.name} reports the wrong water line`);
    // Probe somewhere genuinely outside every lake. Fixing on one bearing
    // at three radii assumes a lake has that much clear water around it,
    // and two of them legitimately sit closer than that.
    let probed = false;
    for (let a = 0; a < 12 && !probed; a++) {
      const th = (a / 12) * Math.PI * 2;
      const px = L.x + Math.cos(th) * L.radius * 3;
      const pz = L.z + Math.sin(th) * L.radius * 3;
      if (world.lakeAt(px, pz)) continue;
      probed = true;
      assert.equal(
        world.waterLevelAt(px, pz),
        WORLD.waterLevel,
        'the lake water line leaks beyond its shore'
      );
    }
    assert.ok(probed, `${L.name} is hemmed in by other lakes on every bearing`);
  }
});

test('the forest clusters into stands rather than spreading evenly', () => {
  const biome = createBiome(world);
  let open = 0;
  let thick = 0;
  const n = 20000;
  for (let i = 0; i < n; i++) {
    const x = Math.random() * 2600 - 1300;
    const z = Math.random() * 2600 - 1300;
    const d = biome.forestDensity(x, z);
    if (d < 0.12) open++;
    else if (d > 0.75) thick++;
  }
  // Both clearings and closed canopy should be easy to find.
  assert.ok(open / n > 0.05, `only ${((open / n) * 100).toFixed(1)}% of the valley is open`);
  assert.ok(thick / n > 0.15, `only ${((thick / n) * 100).toFixed(1)}% is thick forest`);
});

test('the world builds fast enough to be worth waiting for', () => {
  const t0 = performance.now();
  const w = createWorld(31337);
  const t = buildTrails(w);
  scatterForest(w, t, { quality: 'medium' });
  const ms = performance.now() - t0;
  assert.ok(ms < 6000, `generating the world took ${(ms / 1000).toFixed(1)} s`);
});
