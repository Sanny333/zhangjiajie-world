import test from 'node:test';
import assert from 'node:assert/strict';
import { createNoise2D, mulberry32, fbm, ridged, smoothstep, clamp, lerp, smoothMax } from '../../src/world/noise.js';

test('mulberry32 is deterministic and stays in [0,1)', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  for (let i = 0; i < 500; i++) {
    const v = a();
    assert.equal(v, b());
    assert.ok(v >= 0 && v < 1, `value out of range: ${v}`);
  }
});

test('simplex noise is deterministic for a given seed', () => {
  const a = createNoise2D(7);
  const b = createNoise2D(7);
  const c = createNoise2D(8);
  let differs = 0;
  for (let i = 0; i < 200; i++) {
    const x = i * 0.37;
    const y = -i * 0.11;
    assert.equal(a(x, y), b(x, y));
    if (a(x, y) !== c(x, y)) differs++;
  }
  assert.ok(differs > 150, 'a different seed should give a different field');
});

test('simplex noise stays within [-1, 1] and is not constant', () => {
  const n = createNoise2D(1234);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < 80000; i++) {
    const v = n((i % 311) * 0.137 - 20, Math.floor(i / 311) * 0.211 - 20);
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  assert.ok(min >= -1.001 && max <= 1.001, `range was ${min}..${max}`);
  assert.ok(max - min > 1.2, 'field looks degenerate');
});

test('simplex noise is continuous', () => {
  const n = createNoise2D(99);
  let worst = 0;
  for (let i = 0; i < 4000; i++) {
    const x = Math.random() * 60 - 30;
    const y = Math.random() * 60 - 30;
    worst = Math.max(worst, Math.abs(n(x, y) - n(x + 1e-3, y)));
  }
  // A 1e-3 step must not produce a jump; gradients are bounded.
  assert.ok(worst < 0.02, `discontinuity of ${worst}`);
});

test('fbm and ridged stay in their documented ranges', () => {
  const n = createNoise2D(5);
  let fMin = Infinity, fMax = -Infinity, rMin = Infinity, rMax = -Infinity;
  for (let i = 0; i < 20000; i++) {
    const x = Math.random() * 200 - 100;
    const y = Math.random() * 200 - 100;
    const f = fbm(n, x, y, 5);
    const r = ridged(n, x, y, 4);
    fMin = Math.min(fMin, f); fMax = Math.max(fMax, f);
    rMin = Math.min(rMin, r); rMax = Math.max(rMax, r);
  }
  assert.ok(fMin >= -1.001 && fMax <= 1.001, `fbm range ${fMin}..${fMax}`);
  assert.ok(rMin >= -0.001 && rMax <= 1.001, `ridged range ${rMin}..${rMax}`);
});

test('helpers behave', () => {
  assert.equal(clamp(5, 0, 1), 1);
  assert.equal(clamp(-5, 0, 1), 0);
  assert.equal(lerp(0, 10, 0.25), 2.5);
  assert.equal(smoothstep(0, 1, -1), 0);
  assert.equal(smoothstep(0, 1, 2), 1);
  assert.equal(smoothstep(0, 1, 0.5), 0.5);
  // smoothMax never falls below either input.
  for (let i = 0; i < 200; i++) {
    const a = Math.random() * 10 - 5;
    const b = Math.random() * 10 - 5;
    assert.ok(smoothMax(a, b, 1) >= Math.max(a, b) - 1e-9);
  }
});
