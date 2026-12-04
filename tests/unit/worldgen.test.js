import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, WORLD, islandVAt, islandYAt } from '../../src/world/worldgen.js';

const world = createWorld();

test('the world generates a populated valley', () => {
  assert.ok(world.pillars.length > 100, `only ${world.pillars.length} columns`);
  assert.equal(world.islands.length, 16);
  for (const p of world.pillars) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z));
    assert.ok(p.height > 50 && p.height < 600, `height ${p.height}`);
    assert.ok(p.radius > 2 && p.radius < 40, `radius ${p.radius}`);
  }
});

test('columns are slender, as Wulingyuan quartzite is', () => {
  const ratios = world.pillars.map((p) => p.height / (p.radius * 2));
  const median = ratios.sort((a, b) => a - b)[ratios.length >> 1];
  assert.ok(median > 7, `median height:width ratio only ${median.toFixed(1)}:1`);
});

test('the same seed always builds the same world', () => {
  const a = createWorld(777);
  const b = createWorld(777);
  assert.equal(a.pillars.length, b.pillars.length);
  for (let i = 0; i < a.pillars.length; i += 17) {
    assert.equal(a.pillars[i].x, b.pillars[i].x);
    assert.equal(a.pillars[i].height, b.pillars[i].height);
  }
  assert.equal(a.terrainHeight(13.5, -92.25), b.terrainHeight(13.5, -92.25));
});

test('terrain heights are finite everywhere in the playable area', () => {
  for (let i = 0; i < 20000; i++) {
    const x = Math.random() * 3600 - 1800;
    const z = Math.random() * 3600 - 1800;
    const h = world.terrainHeight(x, z);
    assert.ok(Number.isFinite(h), `terrainHeight(${x}, ${z}) = ${h}`);
  }
});

test('the valley floor sits above the water except in the brook', () => {
  let wet = 0;
  let wetAwayFromStream = 0;
  const samples = 40000;
  for (let i = 0; i < samples; i++) {
    const x = Math.random() * 2800 - 1400;
    const z = Math.random() * 2800 - 1400;
    if (world.terrainHeight(x, z) < WORLD.waterLevel) {
      wet++;
      if (world.distanceToStream(x, z) > 70) wetAwayFromStream++;
    }
  }
  assert.ok(wet / samples < 0.05, `${((wet / samples) * 100).toFixed(1)}% of the valley is flooded`);
  assert.equal(wetAwayFromStream, 0, 'water appeared away from the brook');
});

test('maxRadius bounds the column surface at every angle and height', () => {
  for (const p of world.pillars) {
    for (let i = 0; i < 72; i++) {
      for (let j = 0; j <= WORLD.pillarRows; j += 2) {
        const r = world.pillarRadius(p, (i / 72) * Math.PI * 2, j / WORLD.pillarRows);
        assert.ok(r <= p.maxRadius, `column ${p.id}: r=${r} exceeds bound ${p.maxRadius}`);
      }
    }
  }
});

test('the faceted radius matches the drawn polygon exactly', () => {
  const sides = WORLD.pillarSides;
  const step = (Math.PI * 2) / sides;
  for (const p of world.pillars.slice(0, 60)) {
    for (let j = 0; j <= WORLD.pillarRows; j += 5) {
      const t = j / WORLD.pillarRows;
      for (let i = 0; i < sides; i++) {
        const a = i * step;
        const b = a + step;
        const ra = world.pillarRadius(p, a, t);
        const rb = world.pillarRadius(p, b, t);
        for (const f of [0.0, 0.25, 0.5, 0.75, 1.0]) {
          const th = a + f * step;
          // Exact ray/segment intersection, independent of the polar formula.
          const Ax = ra * Math.cos(a), Az = ra * Math.sin(a);
          const Bx = rb * Math.cos(b), Bz = rb * Math.sin(b);
          const dx = Math.cos(th), dz = Math.sin(th);
          const denom = (Ax - Bx) * dz - (Az - Bz) * dx;
          const s = (Ax * dz - Az * dx) / denom;
          const expected = Math.hypot(Ax + s * (Bx - Ax), Az + s * (Bz - Az));
          const got = world.pillarRadiusFaceted(p, th, t);
          assert.ok(Math.abs(got - expected) < 1e-6,
            `column ${p.id}: faceted radius ${got} vs polygon ${expected}`);
        }
      }
    }
  }
});

test('every point on a column surface is reported as solid ground', () => {
  // Sample points that lie exactly on the rendered mesh (vertex-angle agnostic,
  // chord-interpolated between rows) and confirm surfaceHeight never reports a
  // surface below them - that would let the player fall through the rock.
  const rows = WORLD.pillarRows;
  let s = 20240815;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  let checked = 0;
  for (const p of world.pillars) {
    for (let k = 0; k < 40; k++) {
      const th = rnd() * Math.PI * 2;
      const j = Math.floor(rnd() * rows);
      const f = rnd();
      const t0 = j / rows, t1 = (j + 1) / rows;
      const r0 = world.pillarRadiusFaceted(p, th, t0);
      const r1 = world.pillarRadiusFaceted(p, th, t1);
      const t = t0 + (t1 - t0) * f;
      const r = (r0 + (r1 - r0) * f) * 0.999;
      const x = p.x + r * Math.cos(th);
      const z = p.z + r * Math.sin(th);
      const yMesh = p.baseY + t * p.height;
      const ySurf = world.surfaceHeight(x, z);
      assert.ok(ySurf + 0.05 >= yMesh,
        `column ${p.id}: surface reported at ${ySurf.toFixed(2)} but rock is at ${yMesh.toFixed(2)}`);
      checked++;
    }
  }
  assert.ok(checked > 1000);
});

test('a column summit is flat and reachable', () => {
  for (const p of world.pillars.slice(0, 40)) {
    const top = p.baseY + p.height;
    assert.equal(world.surfaceHeight(p.x, p.z), top);
    // A metre off centre is still the summit, not the side.
    assert.equal(world.surfaceHeight(p.x + 1, p.z + 1), top);
  }
});

test('floating island decks only count as ground from above', () => {
  for (const isl of world.islands) {
    const fromAbove = world.surfaceHeight(isl.x, isl.z, isl.deckY + 50);
    const fromBelow = world.surfaceHeight(isl.x, isl.z, 0);
    assert.ok(fromAbove > isl.deckY - 1, 'deck not found from above');
    assert.ok(fromBelow < isl.deckY - 10, 'deck wrongly reported from below the island');
    assert.equal(fromBelow, world.terrainHeight(isl.x, isl.z));
  }
});

test('island keel maths round-trips', () => {
  for (const isl of world.islands) {
    for (const v of [0, 0.25, 0.5, 0.9, 1]) {
      const y = islandYAt(isl, v);
      assert.ok(Math.abs(islandVAt(isl, y) - v) < 1e-9, `v round-trip failed at ${v}`);
    }
  }
});

test('the spawn point is level, dry, and clear of the columns', () => {
  const { x, z } = world.spawn;
  const h = world.surfaceHeight(x, z);
  assert.ok(h > WORLD.waterLevel + 2, 'spawning in the water');
  assert.equal(h, world.terrainHeight(x, z), 'spawning inside a column');
  // Flat enough to stand on.
  for (const [dx, dz] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) {
    assert.ok(Math.abs(world.surfaceHeight(x + dx, z + dz) - h) < 1.2, 'spawn is on a slope');
  }
});

test('collision queries are fast enough for a 60 Hz loop', () => {
  const t0 = performance.now();
  const N = 100000;
  for (let i = 0; i < N; i++) {
    world.surfaceHeight(Math.random() * 2000 - 1000, Math.random() * 2000 - 1000, 50);
  }
  const perCall = ((performance.now() - t0) * 1000) / N; // microseconds
  assert.ok(perCall < 25, `surfaceHeight took ${perCall.toFixed(1)}us per call`);
});
