import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld } from '../../src/world/worldgen.js';
import { buildTrails } from '../../src/world/trails.js';
import { GroundCover } from '../../src/world/vegetation.js';

const world = createWorld();
const trails = buildTrails(world);

/** A GroundCover built without touching the texture atlas (no DOM in tests). */
function makeField(opts = {}) {
  const geo = new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.MeshBasicMaterial();
  return new GroundCover(world, trails, {
    name: 'test-cover',
    geometry: geo,
    material: mat,
    cols: 24,
    spacing: 2,
    size: [0.4, 1.0],
    salt: 500,
    chance: 1,
    ...opts,
  });
}

/** Every visible instance, as world position rounded to the millimetre. */
function snapshot(field) {
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const out = new Map();
  for (let i = 0; i < field.count; i++) {
    field.mesh.getMatrixAt(i, m);
    m.decompose(p, q, s);
    if (s.y <= 1e-6) continue; // hidden
    out.set(`${p.x.toFixed(3)},${p.z.toFixed(3)}`, {
      y: p.y,
      scale: s.y,
      index: i,
    });
  }
  return out;
}

test('ground cover stays put as the player walks past it', () => {
  const field = makeField();
  field.update(0, 0);
  const before = snapshot(field);
  assert.ok(before.size > 50, `only ${before.size} plants placed`);

  // Walk a few metres: plants still in range must not have moved at all.
  field.update(6, 4);
  const after = snapshot(field);

  let shared = 0;
  for (const [key, a] of before) {
    const b = after.get(key);
    if (!b) continue;
    shared++;
    assert.equal(b.y, a.y, `plant at ${key} changed height`);
    assert.equal(b.scale, a.scale, `plant at ${key} changed size`);
  }
  assert.ok(
    shared > before.size * 0.6,
    `only ${shared} of ${before.size} plants survived a six metre walk`
  );
});

test('ground cover is identical regardless of the route taken to a place', () => {
  // The whole point of anchoring to world cells: where you came from cannot
  // change what grows where.
  const a = makeField();
  a.update(0, 0);
  a.update(40, 0);
  a.update(40, 40);

  const b = makeField();
  b.update(-120, 90);
  b.update(40, 40);

  const sa = snapshot(a);
  const sb = snapshot(b);
  assert.equal(sa.size, sb.size, 'different number of plants at the same spot');
  for (const [key, va] of sa) {
    const vb = sb.get(key);
    assert.ok(vb, `plant at ${key} missing on the other route`);
    assert.equal(vb.y, va.y);
    assert.equal(vb.scale, va.scale);
  }
});

test('a plant keeps its exact world position across a long traverse', () => {
  const field = makeField({ cols: 32, spacing: 1.5 });
  field.update(0, 0);
  const origin = snapshot(field);
  const [key, first] = [...origin.entries()][10];
  const [x, z] = key.split(',').map(Number);

  // Wander away and come back.
  for (const [px, pz] of [[8, 0], [14, 9], [6, 14], [0, 6], [0, 0]]) {
    field.update(px, pz);
    const now = snapshot(field);
    const found = now.get(key);
    const inRange = Math.abs(x - px) < field.radius - 3 && Math.abs(z - pz) < field.radius - 3;
    if (inRange) {
      assert.ok(found, `plant at ${key} vanished while still within range`);
      assert.equal(found.y, first.y);
      assert.equal(found.scale, first.scale);
    }
  }
});

test('ground cover never grows in water, inside rock, or on the bare path', () => {
  const field = makeField({ cols: 40, spacing: 2.5, chance: 1 });
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const q = new THREE.Quaternion();

  let checked = 0;
  const overLake = world.lakes[0];
  for (const [px, pz] of [[0, 0], [400, -700], [-600, 500], [900, 200], [overLake.x, overLake.z]]) {
    field.update(px, pz);
    for (let i = 0; i < field.count; i++) {
      field.mesh.getMatrixAt(i, m);
      m.decompose(p, q, s);
      if (s.y <= 1e-6) continue;
      checked++;
      assert.ok(
        p.y > world.waterLevelAt(p.x, p.z) - 0.5,
        `plant underwater at ${p.x.toFixed(0)}, ${p.z.toFixed(0)}`
      );
      const ground = world.terrainHeight(p.x, p.z);
      assert.ok(
        world.surfaceHeight(p.x, p.z) <= ground + 1.5,
        `plant growing inside a column at ${p.x.toFixed(0)}, ${p.z.toFixed(0)}`
      );
      assert.ok(
        trails.mask.sample(p.x, p.z) <= field.maxWear + 1e-6,
        `plant growing on the bare centre of a path at ${p.x.toFixed(0)}, ${p.z.toFixed(0)}`
      );
    }
  }
  assert.ok(checked > 400, `only ${checked} placements checked`);
});

test('re-centring the field is cheap enough to do while sprinting', () => {
  const field = makeField({ cols: 90, spacing: 1.2 });
  field.update(0, 0);
  const t0 = performance.now();
  // Twenty cell crossings, which is a couple of seconds of running.
  for (let i = 1; i <= 20; i++) field.update(i * 1.3, i * 0.7);
  const perStep = (performance.now() - t0) / 20;
  assert.ok(perStep < 12, `each re-centre took ${perStep.toFixed(1)} ms`);
});

test('the cell hash is stable and well spread', () => {
  assert.equal(GroundCover.hash(3, -7, 11), GroundCover.hash(3, -7, 11));
  assert.notEqual(GroundCover.hash(3, -7, 11), GroundCover.hash(3, -7, 12));
  assert.notEqual(GroundCover.hash(3, -7, 11), GroundCover.hash(4, -7, 11));

  const buckets = new Array(10).fill(0);
  for (let x = -60; x < 60; x++) {
    for (let z = -60; z < 60; z++) {
      buckets[Math.min(9, Math.floor(GroundCover.hash(x, z, 1) * 10))]++;
    }
  }
  const expected = (120 * 120) / 10;
  for (const b of buckets) {
    assert.ok(Math.abs(b - expected) < expected * 0.15, `hash buckets uneven: ${buckets}`);
  }
});
