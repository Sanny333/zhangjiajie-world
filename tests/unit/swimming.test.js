import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, WORLD } from '../../src/world/worldgen.js';
import {
  PLAYER,
  SWIM,
  stepSwim,
  stepGround,
  probeHeight,
  applyDrag,
} from '../../src/player/physics.js';

const world = createWorld();
const lake = world.lakes.reduce((a, b) => (a.radius > b.radius ? a : b));

/** One frame of the buoyancy the controller applies before stepping. */
function float(pos, vel, dt, diving = false) {
  if (!diving) {
    const surface = world.waterLevelAt(pos.x, pos.z);
    const target = surface - SWIM.floatDepth;
    const spring = Math.max(-2, Math.min(SWIM.maxRise, (target - pos.y) * SWIM.buoyancy));
    vel.y += spring * dt;
  }
  applyDrag(vel, SWIM.drag, dt);
}

test('the water queries agree with the lakes and the river', () => {
  for (const L of world.lakes) {
    assert.equal(world.waterLevelAt(L.x, L.z), L.level, `${L.name} reports the wrong surface`);
    assert.ok(world.waterDepthAt(L.x, L.z) > 2, `${L.name} is not deep enough to swim in`);
    assert.ok(world.isSwimmable(L.x, L.z), `${L.name} is not swimmable at its centre`);
    // Beyond the shore it is dry land again.
    assert.ok(
      world.waterDepthAt(L.x + L.radius * 1.5, L.z) < 0,
      `${L.name} reports water beyond its shore`
    );
  }
  // And away from any water, there is none.
  assert.ok(world.waterDepthAt(world.spawn.x, world.spawn.z) < 0);
  assert.equal(world.waterLevelAt(world.spawn.x, world.spawn.z), WORLD.waterLevel);
});

test('buoyancy settles the body at the float line', () => {
  const pos = { x: lake.x, y: lake.level - 6, z: lake.z };
  const vel = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < 600; i++) {
    float(pos, vel, 1 / 60);
    stepSwim(world, pos, vel, 1 / 60);
  }
  const depth = lake.level - pos.y;
  assert.ok(
    Math.abs(depth - SWIM.floatDepth) < 0.12,
    `settled ${depth.toFixed(2)} m down, expected ${SWIM.floatDepth}`
  );
  assert.ok(Math.abs(vel.y) < 0.2, 'still bobbing after ten seconds');
});

test('a swimmer rises from the bed without being pushed', () => {
  const pos = { x: lake.x, y: world.terrainHeight(lake.x, lake.z) + 0.4, z: lake.z };
  const vel = { x: 0, y: 0, z: 0 };
  const start = pos.y;
  for (let i = 0; i < 900; i++) {
    float(pos, vel, 1 / 60);
    stepSwim(world, pos, vel, 1 / 60);
  }
  assert.ok(pos.y > start + 3, `only rose ${(pos.y - start).toFixed(1)} m from the bed`);
  assert.ok(pos.y < lake.level + 0.1, 'floated out of the water');
});

test('diving reaches the bed and stops there', () => {
  const pos = { x: lake.x, y: lake.level - 1, z: lake.z };
  const vel = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < 900; i++) {
    vel.y -= SWIM.verticalThrust * (1 / 60);
    float(pos, vel, 1 / 60, true);
    stepSwim(world, pos, vel, 1 / 60);
  }
  const bed = world.terrainHeight(pos.x, pos.z);
  assert.ok(pos.y >= bed, `sank ${(bed - pos.y).toFixed(2)} m into the lake bed`);
  assert.ok(pos.y - bed < 1.0, `stopped ${(pos.y - bed).toFixed(2)} m above the bed`);
});

test('a swimmer cannot launch out of the water', () => {
  const pos = { x: lake.x, y: lake.level - 1, z: lake.z };
  const vel = { x: 0, y: 0, z: 0 };
  let highest = -Infinity;
  for (let i = 0; i < 600; i++) {
    vel.y += SWIM.verticalThrust * (1 / 60);
    float(pos, vel, 1 / 60);
    stepSwim(world, pos, vel, 1 / 60);
    highest = Math.max(highest, pos.y);
  }
  assert.ok(
    highest <= lake.level + SWIM.breach + 1e-6,
    `breached to ${(highest - lake.level).toFixed(2)} m above the surface`
  );
});

test('swimming stays inside the lake and off the bed', () => {
  const pos = { x: lake.x, y: lake.level - 1, z: lake.z };
  const vel = { x: 0, y: 0, z: 0 };
  let seed = 11;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < 4000; i++) {
    if (i % 60 === 0) {
      const a = rnd() * Math.PI * 2;
      vel.x = Math.cos(a) * PLAYER.swimSpeed;
      vel.z = Math.sin(a) * PLAYER.swimSpeed;
    }
    const diving = i % 400 < 150;
    if (diving) vel.y -= SWIM.verticalThrust * (1 / 60);
    float(pos, vel, 1 / 60, diving);
    const r = stepSwim(world, pos, vel, 1 / 60);
    assert.ok(Number.isFinite(pos.x + pos.y + pos.z), `went non-finite at frame ${i}`);
    const bed = probeHeight(world, pos.x, pos.z, PLAYER.radius, pos.y);
    assert.ok(pos.y >= bed - 1e-6, `sank into the bed at frame ${i}`);
    assert.ok(r.submersion > -SWIM.breach - 1e-6, `left the water at frame ${i}`);
  }
});

test('wading in gets deep enough to swim, and wading out shallow enough to stand', () => {
  // Walk from the shore toward the middle and watch the depth cross the
  // swimming threshold.
  let enteredAt = null;
  for (let d = lake.radius * 1.1; d > 0; d -= 1) {
    const x = lake.x + d;
    const depth = world.waterDepthAt(x, lake.z);
    if (depth > SWIM.enterDepth && enteredAt === null) enteredAt = d;
  }
  assert.ok(enteredAt !== null, 'nowhere on this lake is deep enough to swim');
  assert.ok(enteredAt < lake.radius, 'the swimming line is outside the shoreline');

  // And the thresholds have hysteresis, or you would flicker at the edge.
  assert.ok(SWIM.exitDepth < SWIM.enterDepth, 'entering and leaving the water will oscillate');
});

test('walking downhill into a lake ends up in water, not standing on the bed', () => {
  // Start on the shore and walk straight at the middle.
  const dir = { x: -1, z: 0 };
  const pos = { x: lake.x + lake.radius * 1.12, y: 0, z: lake.z };
  pos.y = probeHeight(world, pos.x, pos.z, PLAYER.radius, Infinity);
  const vel = { x: 0, y: 0, z: 0 };
  let grounded = true;
  let swamAt = null;

  for (let i = 0; i < 900 && swamAt === null; i++) {
    vel.x = dir.x * PLAYER.walkSpeed;
    vel.z = dir.z * PLAYER.walkSpeed;
    grounded = stepGround(world, pos, vel, 1 / 60, grounded).grounded;
    const surface = world.waterLevelAt(pos.x, pos.z);
    const depth = surface - world.terrainHeight(pos.x, pos.z);
    if (depth > SWIM.enterDepth && surface - pos.y > 1.0) swamAt = { ...pos };
  }

  assert.ok(swamAt, 'walked into the lake without ever starting to swim');
  assert.ok(
    Math.hypot(swamAt.x - lake.x, swamAt.z - lake.z) < lake.radius,
    'started swimming outside the shoreline'
  );
});
