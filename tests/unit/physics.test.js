import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../../src/world/worldgen.js';
import {
  PLAYER,
  probeHeight,
  moveOnGround,
  stepGround,
  stepFlight,
  resolvePillarPenetration,
  resolveIslandPenetration,
  applyBoundary,
  applyDrag,
  applyGroundFriction,
  accelerateTowards,
  clampSpeed,
} from '../../src/player/physics.js';

/** A world with a hand-written height field, for testing movement rules alone. */
function fakeWorld(heightFn) {
  return {
    config: { halfSize: 1500, waterLevel: 1.5 },
    islands: [],
    pillars: [],
    surfaceHeight: (x, z) => heightFn(x, z),
    pillarsNear: () => [],
    pillarRadiusFaceted: () => 0,
    islandHullRadiusAt: () => 0,
  };
}

const FLAT = fakeWorld(() => 10);

test('probeHeight reports the highest ground under the body, not just the centre', () => {
  // A wall at x > 5; the centre is clear but the body overlaps it.
  const w = fakeWorld((x) => (x > 5 ? 100 : 0));
  assert.equal(probeHeight(w, 0, 0, PLAYER.radius, Infinity), 0);
  assert.equal(probeHeight(w, 5.2, 0, PLAYER.radius, Infinity), 100);
  assert.equal(probeHeight(w, 4.8, 0, PLAYER.radius, Infinity), 100, 'body overlap missed');
});

test('moveOnGround crosses flat ground unimpeded', () => {
  const r = moveOnGround(FLAT, { x: 0, y: 10, z: 0 }, 3, 4);
  assert.equal(r.x, 3);
  assert.equal(r.z, 4);
  assert.equal(r.ground, 10);
  assert.equal(r.hitWall, false);
});

test('moveOnGround steps up a kerb but is stopped by a wall', () => {
  const kerb = fakeWorld((x) => (x > 2 ? 10.5 : 10));
  const step = moveOnGround(kerb, { x: 0, y: 10, z: 0 }, 4, 0);
  assert.equal(step.x, 4, 'should have stepped up 0.5 m');
  assert.equal(step.ground, 10.5);

  const wall = fakeWorld((x) => (x > 2 ? 40 : 10));
  const blocked = moveOnGround(wall, { x: 0, y: 10, z: 0 }, 4, 0);
  assert.equal(blocked.x, 0, 'walked through a 30 m wall');
  assert.equal(blocked.hitWall, true);
});

test('moveOnGround slides along a wall instead of sticking to it', () => {
  const wall = fakeWorld((x) => (x > 2 ? 40 : 10));
  // Pushing diagonally into the wall should still carry the player along z.
  const r = moveOnGround(wall, { x: 0, y: 10, z: 0 }, 4, 4);
  assert.equal(r.x, 0, 'moved into the wall');
  assert.equal(r.z, 4, 'did not slide along the wall');
  assert.equal(r.hitWall, false, 'a successful slide is not a dead stop');
});

test('stepGround applies gravity and lands cleanly', () => {
  const pos = { x: 0, y: 30, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  let grounded = false;
  let frames = 0;
  while (!grounded && frames < 600) {
    grounded = stepGround(FLAT, pos, vel, 1 / 60, grounded).grounded;
    frames++;
  }
  assert.ok(grounded, 'never landed');
  assert.equal(pos.y, 10);
  assert.equal(vel.y, 0);
  // sqrt(2 * 20 / 26) = 1.24 s of fall
  assert.ok(frames > 60 && frames < 100, `landed after ${frames} frames`);
});

test('stepGround reports the impact speed exactly once', () => {
  const pos = { x: 0, y: 60, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  let grounded = false;
  let reports = 0;
  for (let i = 0; i < 400; i++) {
    const r = stepGround(FLAT, pos, vel, 1 / 60, grounded);
    if (r.landedHard > 0) reports++;
    grounded = r.grounded;
  }
  assert.equal(reports, 1, `landing was reported ${reports} times`);
});

test('stepGround keeps the player glued to a downhill slope', () => {
  // A 30-degree ramp descending along +x.
  const ramp = fakeWorld((x) => 50 - x * 0.577);
  const pos = { x: 0, y: 50, z: 0 };
  const vel = { x: 10, y: 0, z: 0 };
  let grounded = true;
  let airborne = 0;
  for (let i = 0; i < 120; i++) {
    const r = stepGround(ramp, pos, vel, 1 / 60, grounded);
    grounded = r.grounded;
    if (!grounded) airborne++;
    vel.x = 10; // hold the input steady
  }
  assert.equal(airborne, 0, `left the ground ${airborne} times walking downhill`);
  assert.ok(Math.abs(pos.y - ramp.surfaceHeight(pos.x, 0)) < 1e-6, 'drifted off the ramp');
});

test('stepGround never tunnels through the floor, even at terminal velocity', () => {
  const pos = { x: 0, y: 900, z: 0 };
  const vel = { x: 0, y: -400, z: 0 };
  let grounded = false;
  for (let i = 0; i < 2000 && !grounded; i++) {
    grounded = stepGround(FLAT, pos, vel, 1 / 20, grounded).grounded;
    assert.ok(pos.y >= 10 - 1e-9, `fell to ${pos.y}, below the floor`);
  }
  assert.ok(grounded);
});

test('accelerateTowards converges without overshooting', () => {
  const vel = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < 200; i++) {
    accelerateTowards(vel, 7, 0, 48, 1 / 60);
    assert.ok(vel.x <= 7 + 1e-9, `overshot to ${vel.x}`);
  }
  assert.ok(Math.abs(vel.x - 7) < 1e-6, `converged to ${vel.x}`);
});

test('clampSpeed limits the 3D magnitude and reports it', () => {
  const vel = { x: 30, y: 40, z: 0 };
  assert.equal(clampSpeed(vel, 100), 50);
  assert.equal(clampSpeed(vel, 25), 25);
  assert.ok(Math.abs(Math.hypot(vel.x, vel.y, vel.z) - 25) < 1e-9);
});

test('drag and friction are frame-rate independent', () => {
  const a = { x: 10, y: 10, z: 10 };
  const b = { x: 10, y: 10, z: 10 };
  for (let i = 0; i < 60; i++) applyDrag(a, 2, 1 / 60);
  for (let i = 0; i < 240; i++) applyDrag(b, 2, 1 / 240);
  assert.ok(Math.abs(a.x - b.x) < 1e-9, `${a.x} vs ${b.x}`);

  const c = { x: 10, y: 5, z: 10 };
  applyGroundFriction(c, 11, 1 / 60);
  assert.equal(c.y, 5, 'friction must not touch vertical speed');
});

test('the boundary turns the player back without a hard stop', () => {
  const pos = { x: 1400, y: 50, z: 0 };
  const vel = { x: 40, y: 0, z: 0 };
  const t = applyBoundary(pos, vel);
  assert.ok(t > 0 && t <= 1);
  assert.ok(vel.x < 40, 'outward speed was not reduced');

  const inside = { x: 100, y: 50, z: 0 };
  const v2 = { x: 40, y: 0, z: 0 };
  assert.equal(applyBoundary(inside, v2), 0);
  assert.equal(v2.x, 40, 'the middle of the valley should be untouched');

  const far = { x: 3000, y: 50, z: 0 };
  applyBoundary(far, { x: 0, y: 0, z: 0 });
  assert.ok(Math.hypot(far.x, far.z) <= 1460 + 1e-9, 'escaped the valley');
});

/* ---------------- integration against the real world ---------------- */

const world = createWorld();

test('flight is stopped by the ground and by the sky', () => {
  const pos = { x: world.spawn.x, y: world.spawn.y + 200, z: world.spawn.z };
  const vel = { x: 0, y: -300, z: 0 };
  for (let i = 0; i < 200; i++) stepFlight(world, pos, vel, 1 / 60);
  const floor = probeHeight(world, pos.x, pos.z, PLAYER.radius, pos.y);
  assert.ok(pos.y >= floor + PLAYER.flyClearance - 1e-6, `sank to ${pos.y}, floor is ${floor}`);

  const up = { x: 0, y: 500, z: 0 };
  const upVel = { x: 0, y: 400, z: 0 };
  for (let i = 0; i < 300; i++) stepFlight(world, up, upVel, 1 / 60);
  assert.ok(up.y <= 900 + 1e-6, `climbed to ${up.y}`);
});

test('flying into a column pushes you out, never through it', () => {
  const p = world.pillars.find((q) => q.height > 160);
  const t = 0.5;
  const y = p.baseY + t * p.height;
  // Start outside and fly straight at the axis, fast.
  const pos = { x: p.x + p.maxRadius + 25, y, z: p.z };
  const vel = { x: -120, y: 0, z: 0 };
  let minClearance = Infinity;
  for (let i = 0; i < 180; i++) {
    stepFlight(world, pos, vel, 1 / 60);
    const tt = (pos.y - p.baseY) / p.height;
    if (tt >= 0 && tt <= 1) {
      const d = Math.hypot(pos.x - p.x, pos.z - p.z);
      const r = world.pillarRadiusFaceted(p, Math.atan2(pos.z - p.z, pos.x - p.x), tt);
      minClearance = Math.min(minClearance, d - r);
    }
  }
  assert.ok(minClearance > -0.05, `ended up ${(-minClearance).toFixed(2)} m inside the rock`);
});

test('resolvePillarPenetration ejects a point from inside a column', () => {
  const p = world.pillars[10];
  const pos = { x: p.x + 0.5, y: p.baseY + p.height * 0.4, z: p.z + 0.3 };
  assert.equal(resolvePillarPenetration(world, pos, 0.4), true);
  const t = (pos.y - p.baseY) / p.height;
  const d = Math.hypot(pos.x - p.x, pos.z - p.z);
  const r = world.pillarRadiusFaceted(p, Math.atan2(pos.z - p.z, pos.x - p.x), t);
  assert.ok(d >= r + 0.4 - 1e-6, `only reached ${d}, surface is at ${r}`);
});

test('resolveIslandPenetration ejects a point from inside a keel', () => {
  const isl = world.islands[3];
  const y = isl.deckY - isl.depth * 0.25;
  const pos = { x: isl.x, y, z: isl.z };
  assert.equal(resolveIslandPenetration(world, pos, 0.4), true);
  assert.ok(Math.hypot(pos.x - isl.x, pos.z - isl.z) > 1, 'stayed inside the island');
});

test('walking never leaves the player standing inside rock', () => {
  // Spiral outward from a column's foot and confirm the body is always clear.
  const p = world.pillars.find((q) => q.height > 150);
  const pos = { x: p.x, y: 0, z: p.z + p.maxRadius + 6 };
  pos.y = probeHeight(world, pos.x, pos.z, PLAYER.radius, Infinity);
  const vel = { x: 0, y: 0, z: 0 };
  let grounded = true;
  for (let i = 0; i < 900; i++) {
    const a = i * 0.02;
    vel.x = Math.cos(a) * 12;
    vel.z = Math.sin(a) * 12;
    grounded = stepGround(world, pos, vel, 1 / 60, grounded).grounded;
    const here = world.surfaceHeight(pos.x, pos.z, pos.y + PLAYER.stepHeight);
    assert.ok(pos.y >= here - 1e-6, `sank ${(here - pos.y).toFixed(3)} m into the ground`);
  }
});

test('a long random walk stays finite and on the ground', () => {
  const pos = { x: world.spawn.x, y: world.spawn.y, z: world.spawn.z };
  pos.y = probeHeight(world, pos.x, pos.z, PLAYER.radius, Infinity);
  const vel = { x: 0, y: 0, z: 0 };
  let grounded = true;
  let seed = 4;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < 4000; i++) {
    if (i % 40 === 0) {
      const a = rnd() * Math.PI * 2;
      vel.x = Math.cos(a) * 14;
      vel.z = Math.sin(a) * 14;
    }
    if (i % 173 === 0 && grounded) vel.y = PLAYER.jumpSpeed;
    const r = stepGround(world, pos, vel, 1 / 60, grounded);
    grounded = r.grounded;
    assert.ok(Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z),
      `position went non-finite at frame ${i}`);
    assert.ok(pos.y > -100 && pos.y < 1000, `escaped the world at y=${pos.y}`);
  }
});
