import { test, expect } from '@playwright/test';
import { launchGame, state, holdKey, advanceFrames, horizontalDistance, expectFinite } from './helpers.js';

test('W walks the character forward, along the way the camera is facing', async ({ page }) => {
  await launchGame(page);
  const before = await state(page);
  await holdKey(page, 'w', 45);
  const after = await state(page);

  const moved = horizontalDistance(before, after);
  expect(moved, 'the character did not move when W was held').toBeGreaterThan(2);
  expect(after.grounded, 'walking across the clearing should not leave the ground').toBe(true);

  // Ground-plane forward for a yaw of y is (-sin y, 0, -cos y).
  const fx = -Math.sin(before.yaw);
  const fz = -Math.cos(before.yaw);
  const dx = (after.x - before.x) / moved;
  const dz = (after.z - before.z) / moved;
  expect(dx * fx + dz * fz, 'moved, but not in the direction being faced').toBeGreaterThan(0.75);
  expectFinite(after, 'after walking');
});

test('S, A and D move backward and sideways', async ({ page }) => {
  await launchGame(page);

  const origin = await state(page);
  await holdKey(page, 's', 35);
  const back = await state(page);
  const fx = -Math.sin(origin.yaw);
  const fz = -Math.cos(origin.yaw);
  const d1 = horizontalDistance(origin, back);
  expect(d1).toBeGreaterThan(1.5);
  expect(((back.x - origin.x) * fx + (back.z - origin.z) * fz) / d1).toBeLessThan(-0.7);

  const beforeStrafe = await state(page);
  await holdKey(page, 'd', 35);
  const right = await state(page);
  // Right vector for a yaw of y is (cos y, 0, -sin y).
  const rx = Math.cos(beforeStrafe.yaw);
  const rz = -Math.sin(beforeStrafe.yaw);
  const d2 = horizontalDistance(beforeStrafe, right);
  expect(d2, 'D did not strafe').toBeGreaterThan(1.5);
  expect(((right.x - beforeStrafe.x) * rx + (right.z - beforeStrafe.z) * rz) / d2).toBeGreaterThan(0.7);

  const beforeLeft = await state(page);
  await holdKey(page, 'a', 35);
  const left = await state(page);
  const d3 = horizontalDistance(beforeLeft, left);
  expect(d3, 'A did not strafe').toBeGreaterThan(1.5);
  const lx = Math.cos(beforeLeft.yaw);
  const lz = -Math.sin(beforeLeft.yaw);
  expect(((left.x - beforeLeft.x) * lx + (left.z - beforeLeft.z) * lz) / d3).toBeLessThan(-0.7);
});

test('Shift sprints noticeably faster than a walk', async ({ page }) => {
  await launchGame(page);

  /**
   * Measures travel over a fixed number of frames while the keys are still
   * held. Sampling after release would read the speed after ground friction
   * has already taken most of it.
   */
  async function measure(keys) {
    await page.evaluate(() => {
      const g = window.__GAME__;
      g.teleport(36, 430);
      g.setLook(Math.PI, 0.03);
    });
    await advanceFrames(page, 6);

    for (const k of keys) await page.keyboard.down(k);
    try {
      await advanceFrames(page, 14); // reach a steady speed
      const a = await state(page);
      await advanceFrames(page, 30);
      const b = await state(page);
      return { distance: horizontalDistance(a, b), speed: b.speed };
    } finally {
      for (const k of keys) await page.keyboard.up(k);
      await advanceFrames(page, 10);
    }
  }

  const walk = await measure(['w']);
  const sprint = await measure(['w', 'Shift']);

  expect(walk.speed, `walking speed was ${walk.speed.toFixed(1)} m/s`).toBeGreaterThan(5.5);
  expect(walk.speed).toBeLessThan(9);
  expect(sprint.speed, `sprint speed was ${sprint.speed.toFixed(1)} m/s`).toBeGreaterThan(11);

  expect(
    sprint.distance,
    `sprint covered ${sprint.distance.toFixed(1)} m, walk covered ${walk.distance.toFixed(1)} m`
  ).toBeGreaterThan(walk.distance * 1.5);
});

test('Space jumps and the character comes back down to the ground', async ({ page }) => {
  await launchGame(page);
  const before = await state(page);
  expect(before.grounded).toBe(true);

  await page.keyboard.press('Space');
  await advanceFrames(page, 4);

  let peak = -Infinity;
  for (let i = 0; i < 12; i++) {
    const s = await state(page);
    peak = Math.max(peak, s.y);
    await advanceFrames(page, 2);
  }
  expect(peak - before.y, 'the character never left the ground').toBeGreaterThan(1.0);

  await page.waitForFunction(() => window.__GAME__.state.grounded === true, null, { timeout: 60000 });
  const after = await state(page);
  expect(Math.abs(after.y - before.y), 'did not return to the ground').toBeLessThan(1.5);
});

test('the character follows the terrain rather than floating or sinking', async ({ page }) => {
  await launchGame(page);
  for (let leg = 0; leg < 4; leg++) {
    await page.evaluate((i) => window.__GAME__.setLook(i * 1.6, 0.05), leg);
    await holdKey(page, 'w', 30, ['Shift']);
    const s = await state(page);
    if (!s.grounded) continue; // mid-step off a kerb is fine
    const ground = await page.evaluate(
      ([x, z, y]) => window.__GAME__.surfaceHeight(x, z, y + 1.2),
      [s.x, s.z, s.y]
    );
    expect(Math.abs(s.y - ground), `floating ${(s.y - ground).toFixed(2)} m off the ground`)
      .toBeLessThan(0.15);
  }
});

test('mouse look turns the character, and walking follows the new heading', async ({ page }) => {
  await launchGame(page);
  const before = await state(page);
  await page.evaluate(() => window.__GAME__.look(1.2, 0));
  await advanceFrames(page, 3);
  const turned = await state(page);
  expect(Math.abs(turned.yaw - before.yaw), 'the view did not turn').toBeGreaterThan(0.8);

  const start = await state(page);
  await holdKey(page, 'w', 40);
  const after = await state(page);
  const moved = horizontalDistance(start, after);
  expect(moved).toBeGreaterThan(2);
  const fx = -Math.sin(start.yaw);
  const fz = -Math.cos(start.yaw);
  expect(((after.x - start.x) * fx + (after.z - start.z) * fz) / moved).toBeGreaterThan(0.75);
});

test('a stone column cannot be walked through', async ({ page }) => {
  await launchGame(page);

  // Stand just outside a column and walk straight at it.
  const setup = await page.evaluate(() => {
    const g = window.__GAME__;
    const idx = g.tallestPillar();
    const p = g.pillar(idx);
    g.teleport(p.x + 40, p.z);
    // Face -x, toward the column's axis. Forward is (-sin yaw, 0, -cos yaw),
    // so a yaw of +PI/2 points along -X.
    g.setLook(Math.PI / 2, 0.0);
    return { idx, px: p.x, pz: p.z };
  });
  await advanceFrames(page, 6);

  let worst = Infinity;
  for (let i = 0; i < 14; i++) {
    await holdKey(page, 'w', 8, ['Shift']);
    const c = await page.evaluate((i) => window.__GAME__.pillarClearance(i), setup.idx);
    if (c !== null && Number.isFinite(c)) worst = Math.min(worst, c);
  }
  expect(Number.isFinite(worst), 'never reached the column - the test proves nothing').toBe(true);
  expect(worst, 'never actually got near the rock face').toBeLessThan(2);
  expect(worst, `walked ${(-worst).toFixed(2)} m into solid rock`).toBeGreaterThan(-0.05);

  const s = await state(page);
  expect(horizontalDistance(s, { x: setup.px, z: setup.pz }), 'ended up at the column axis')
    .toBeGreaterThan(1);
  expectFinite(s, 'after colliding');
});

test('sustained random input never produces a broken state', async ({ page }) => {
  const { errors } = await launchGame(page);
  const keys = ['w', 'a', 's', 'd', 'Space'];
  for (let i = 0; i < 16; i++) {
    const k = keys[i % keys.length];
    await page.evaluate((n) => window.__GAME__.look(Math.sin(n) * 0.5, Math.cos(n) * 0.3), i);
    await holdKey(page, k, 6, i % 3 === 0 ? ['Shift'] : []);
    const s = await state(page);
    expectFinite(s, `iteration ${i}`);
    expect(s.y, 'fell out of the world').toBeGreaterThan(-60);
    expect(s.y, 'launched into orbit').toBeLessThan(1000);
    expect(Math.hypot(s.x, s.z), 'escaped the valley').toBeLessThan(1500);
  }
  expect(errors, `console errors: ${errors.join(' | ')}`).toEqual([]);
});
