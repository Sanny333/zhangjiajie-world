import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../../src/world/worldgen.js';
import { buildTrails } from '../../src/world/trails.js';
import { scatterForest } from '../../src/world/scatter.js';
import { buildUndergrowthSolids } from './helpers/solids.js';
import { ObstacleField, buildObstacleField } from '../../src/world/obstacles.js';
import { SPECIES } from '../../src/world/tree.js';
import { stepGround, PLAYER } from '../../src/player/physics.js';

const world = createWorld();
const trails = buildTrails(world);
const { placements } = scatterForest(world, trails, { quality: 'medium' });
const solids = buildUndergrowthSolids(world, trails);
world.obstacles = buildObstacleField(world, placements, solids);

test('the grid finds what is actually there', () => {
  const f = new ObstacleField(100);
  f.add(0, 0, 1, 0, 10);
  f.add(30, 20, 0.5, 5, 8);
  f.build();

  assert.equal(f.overlaps(0, 0, 0.4, 0, 2), true);
  assert.equal(f.overlaps(1.5, 0, 0.4, 0, 2), false, 'reported a hit from outside the radius');
  assert.equal(f.overlaps(1.3, 0, 0.4, 0, 2), true, 'missed a body overlapping the edge');
  // Vertical spans matter: this one starts five metres up.
  assert.equal(f.overlaps(30, 20, 0.4, 0, 2), false, 'collided with something above the body');
  assert.equal(f.overlaps(30, 20, 0.4, 6, 7), true);
});

test('resolving pushes a point just clear, never further', () => {
  const f = new ObstacleField(100);
  f.add(0, 0, 1, 0, 10);
  f.build();

  const p = { x: 0.2, y: 1, z: -0.1 };
  assert.equal(f.resolve(p, 0.4, 0, 2), true);
  const out = Math.hypot(p.x, p.z);
  // Just past touching: the whisker is there so the next overlap test cannot
  // land exactly on the boundary.
  assert.ok(out >= 1.4 && out < 1.405, `ended up at ${out}`);

  // Already clear: nothing should move.
  const q = { x: 5, y: 1, z: 0 };
  assert.equal(f.resolve(q, 0.4, 0, 2), false);
  assert.equal(q.x, 5);
});

test('a point dead centre is still pushed out', () => {
  const f = new ObstacleField(100);
  f.add(0, 0, 1, 0, 10);
  f.build();
  const p = { x: 0, y: 1, z: 0 };
  assert.equal(f.resolve(p, 0.4, 0, 2), true);
  assert.ok(Math.hypot(p.x, p.z) > 1.3, 'a point at the axis was left inside');
});

test('a fallen trunk is solid along its whole length', () => {
  const f = new ObstacleField(100);
  // Lying along +x, six metres long, half a metre thick.
  f.addLying(0, 0, 1, 0, 6, 0.5, 0, 1);
  f.build();
  for (const x of [-2.5, -1, 0, 1, 2.5]) {
    assert.equal(f.overlaps(x, 0, 0.4, 0.2, 1.5), true, `no collision at x = ${x} along the log`);
  }
  assert.equal(f.overlaps(0, 3, 0.4, 0.2, 1.5), false, 'collided beside the log');
  assert.equal(f.overlaps(0, 0, 0.4, 2, 3), false, 'collided above the log');
});

test('the world is made solid from the things that have bulk', () => {
  const f = world.obstacles;
  assert.ok(f.count > 50000, `only ${f.count} solid objects`);

  // Every tree contributes a trunk at its own position.
  let found = 0;
  for (let i = 0; i < placements.length; i += 997) {
    const t = placements[i];
    if (f.overlaps(t.x, t.z, 0.1, t.y + 0.6, t.y + 1.5)) found++;
  }
  assert.ok(found > 100, `only ${found} sampled trees have a solid trunk`);
});

test('foliage is not solid — only the wood is', () => {
  // A point out at the edge of a crown, well clear of the trunk, must be
  // free: you push through leaves, you do not push through bark.
  const tall = placements.filter((p) => p.height > 16).slice(0, 200);
  let blockedInCrown = 0;
  for (const t of tall) {
    const spec = SPECIES[t.species];
    const trunkR = Math.max(0.17, spec.trunk.radius * t.height * 1.4);
    // Out under the canopy but clear of any trunk.
    const x = t.x + trunkR + 2.5;
    const z = t.z;
    if (world.obstacles.overlaps(x, z, 0.42, t.y + 3, t.y + 5)) blockedInCrown++;
  }
  // Some will be blocked by a neighbouring trunk, but not most of them.
  assert.ok(
    blockedInCrown < tall.length * 0.5,
    `${blockedInCrown} of ${tall.length} crown samples were solid`
  );
});

test('walking into a trunk stops you at the bark', () => {
  const candidates = placements.filter(
    (p) => p.height > 18 && Math.abs(p.y - world.terrainHeight(p.x, p.z)) < 2
  );
  let tested = 0;
  let stopped = 0;

  for (const tree of candidates.slice(0, 40)) {
    const spec = SPECIES[tree.species];
    const trunkR = Math.max(0.17, spec.trunk.radius * tree.height * 1.4);
    const sx = tree.x + 7;
    const sz = tree.z;
    const pos = { x: sx, y: world.surfaceHeight(sx, sz), z: sz };
    const vel = { x: 0, y: 0, z: 0 };
    let grounded = true;
    let closest = Infinity;

    for (let i = 0; i < 300; i++) {
      vel.x = -PLAYER.walkSpeed;
      vel.z = 0;
      grounded = stepGround(world, pos, vel, 1 / 60, grounded).grounded;
      closest = Math.min(closest, Math.hypot(pos.x - tree.x, pos.z - tree.z) - trunkR);
    }
    tested++;
    // Either this tree stopped us, or a nearer one did. Never inside either.
    assert.ok(closest > -0.05, `walked ${(-closest).toFixed(2)} m into a trunk`);
    if (closest < 0.8) stopped++;
  }

  assert.ok(tested > 20);
  assert.ok(stopped > 3, `only ${stopped} of ${tested} walks were stopped by the target tree`);
});

test('a long sprint through the forest never ends up inside anything', () => {
  let seed = 4242;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const pos = { x: world.spawn.x, y: world.surfaceHeight(world.spawn.x, world.spawn.z), z: world.spawn.z };
  const vel = { x: 0, y: 0, z: 0 };
  let grounded = true;
  let inside = 0;
  let travelled = 0;
  let prevX = pos.x;
  let prevZ = pos.z;

  for (let i = 0; i < 9000; i++) {
    if (i % 50 === 0) {
      const a = rnd() * Math.PI * 2;
      vel.x = Math.cos(a) * PLAYER.runSpeed;
      vel.z = Math.sin(a) * PLAYER.runSpeed;
    }
    grounded = stepGround(world, pos, vel, 1 / 60, grounded).grounded;
    travelled += Math.hypot(pos.x - prevX, pos.z - prevZ);
    prevX = pos.x;
    prevZ = pos.z;
    // Measured at the body's real height, not the ground's: mid-jump over a
    // boulder is not the same as standing inside one.
    if (
      world.obstacles.overlaps(
        pos.x,
        pos.z,
        0.42,
        pos.y + PLAYER.solidFrom,
        pos.y + PLAYER.solidTo
      )
    ) {
      inside++;
    }
  }

  assert.ok(travelled > 800, `only covered ${travelled.toFixed(0)} m`);
  assert.equal(inside, 0, `spent ${inside} frames inside something solid`);
});

test('the forest is an obstacle course, not a wall', () => {
  // Enough of the floor must stay open to walk around freely.
  let blocked = 0;
  const n = 30000;
  for (let i = 0; i < n; i++) {
    const x = Math.random() * 2400 - 1200;
    const z = Math.random() * 2400 - 1200;
    const y = world.terrainHeight(x, z);
    if (world.obstacles.overlaps(x, z, 0.42, y + PLAYER.solidFrom, y + PLAYER.solidTo)) blocked++;
  }
  const pct = (blocked / n) * 100;
  assert.ok(pct > 1, `only ${pct.toFixed(1)}% of the floor is solid — the forest is not there`);
  assert.ok(pct < 25, `${pct.toFixed(1)}% of the floor is solid — the forest is impassable`);
});

test('the spawn clearing is somewhere you can stand', () => {
  const y = world.surfaceHeight(world.spawn.x, world.spawn.z);
  assert.equal(
    world.obstacles.overlaps(world.spawn.x, world.spawn.z, 0.42, y + PLAYER.solidFrom, y + PLAYER.solidTo),
    false,
    'the player starts inside a tree'
  );
});

test('collision queries are cheap enough to do several times a frame', () => {
  const t0 = performance.now();
  const N = 200000;
  for (let i = 0; i < N; i++) {
    world.obstacles.overlaps(Math.random() * 2000 - 1000, Math.random() * 2000 - 1000, 0.42, 0, 2);
  }
  const perCall = ((performance.now() - t0) * 1000) / N;
  assert.ok(perCall < 3, `each query took ${perCall.toFixed(2)} us`);
});
