import { test, expect } from '@playwright/test';
import { launchGame, state, advanceFrames, holdKey, expectFinite } from './helpers.js';

test('a long mixed session of real input stays stable', async ({ page }) => {
  const { errors } = await launchGame(page);
  await advanceFrames(page, 30);
  const start = await state(page);

  const script = [
    ['w', []],
    ['w', ['Shift']],
    ['a', []],
    ['Space', []],
    ['d', ['Shift']],
    ['s', []],
  ];

  let peakTriangles = 0;
  for (let round = 0; round < 2; round++) {
    for (const [key, mods] of script) {
      await page.evaluate((n) => window.__GAME__.look(Math.sin(n) * 0.35, 0), round * 7 + key.length);
      await holdKey(page, key, 10, mods);
      const s = await state(page);
      expectFinite(s, `walking round ${round}`);
      peakTriangles = Math.max(peakTriangles, s.triangles);
    }

    await page.keyboard.press('f');
    await page.waitForFunction(() => window.__GAME__.state.mode === 'flying', null, { timeout: 30000 });
    await holdKey(page, 'Space', 20);
    await holdKey(page, 'w', 25, ['Shift']);
    await holdKey(page, 'c', 15);
    expectFinite(await state(page), `flying round ${round}`);

    await page.keyboard.press('f');
    await page.waitForFunction(() => window.__GAME__.state.mode === 'ground', null, { timeout: 30000 });
    await advanceFrames(page, 20);
  }

  const after = await state(page);
  expect(after.frames - start.frames, 'the frame loop stalled').toBeGreaterThan(200);
  expect(peakTriangles).toBeGreaterThan(100000);
  expect(Math.hypot(after.x, after.z), 'wandered outside the valley').toBeLessThan(1500);
  expect(errors, `console errors: ${errors.join(' | ')}`).toEqual([]);
});

test('GPU resources are not leaked frame to frame', async ({ page }) => {
  await launchGame(page);
  await advanceFrames(page, 40);

  const held = await page.evaluate(() => window.__GAME__.sceneResourceCount());
  expect(held.geometries).toBeGreaterThan(100);

  // 1. Standing still must settle. The first idle window may still upload a
  //    forest level that has not been drawn yet — three.js does that lazily —
  //    but the second window must allocate nothing whatsoever. Anything that
  //    replaced a buffer per frame would keep climbing forever.
  await advanceFrames(page, 200);
  const idleBefore = await state(page);
  await advanceFrames(page, 180);
  const idleAfter = await state(page);
  expect(idleAfter.frames - idleBefore.frames).toBeGreaterThanOrEqual(180);
  expect(
    idleAfter.geometries - idleBefore.geometries,
    `a settled idle still allocated ${idleAfter.geometries - idleBefore.geometries} geometries`
  ).toBe(0);
  expect(idleAfter.textures - idleBefore.textures).toBe(0);

  // 2. Touring the valley does raise the count: three.js uploads each LOD mesh
  //    the first time it is actually drawn. Flying the identical route again
  //    must add nothing.
  const waypoints = [];
  for (let i = 0; i < 8; i++) waypoints.push([Math.cos(i) * 800, 300, Math.sin(i) * 800, i]);

  async function tour() {
    for (const [x, y, z, look] of waypoints) {
      await page.evaluate(([x, y, z, look]) => {
        const g = window.__GAME__;
        if (g.state.mode !== 'flying') g.toggleFlight();
        g.warp(x, y, z);
        g.setLook(look, 0);
      }, [x, y, z, look]);
      await advanceFrames(page, 14);
    }
    return state(page);
  }

  const firstPass = await tour();
  const secondPass = await tour();

  expect(firstPass.geometries, 'the tour never drew anything new').toBeGreaterThan(idleAfter.geometries);
  expect(
    secondPass.geometries - firstPass.geometries,
    `repeating the identical route added ${secondPass.geometries - firstPass.geometries} geometries`
  ).toBe(0);

  // 3. And the uploaded count can never exceed what the scene actually holds.
  expect(
    secondPass.geometries,
    `${secondPass.geometries} geometries uploaded but the scene only holds ${held.geometries}`
  ).toBeLessThanOrEqual(held.geometries);
  expect(secondPass.textures).toBeLessThan(40);
  expect(secondPass.programs).toBeLessThan(80);
});

test('the simulation is stable under a stalled frame', async ({ page }) => {
  await launchGame(page);
  const before = await state(page);

  // Freeze the main thread, then let the loop resume: the delta is clamped,
  // so the player must not be flung across the valley.
  await page.evaluate(() => {
    const end = Date.now() + 1200;
    while (Date.now() < end) { /* block */ }
  });
  await advanceFrames(page, 10);

  const after = await state(page);
  expectFinite(after, 'after a stall');
  expect(Math.hypot(after.x - before.x, after.z - before.z), 'teleported during the stall')
    .toBeLessThan(5);
  expect(after.grounded).toBe(true);
});

test('a different seed builds a different but equally valid world', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto('/?quality=low&autostart=1&nointro=1&seed=909090', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__GAME_READY__ === true || window.__GAME_ERROR__, null, { timeout: 150000 });
  expect(await page.evaluate(() => window.__GAME_ERROR__ || null)).toBeNull();
  await advanceFrames(page, 20);

  const stats = await page.evaluate(() => window.__GAME__.stats);
  expect(stats.pillars).toBeGreaterThan(100);

  const s = await state(page);
  const ground = await page.evaluate(([x, z]) => window.__GAME__.surfaceHeight(x, z), [s.x, s.z]);
  expect(Math.abs(s.y - ground)).toBeLessThan(0.2);

  await holdKey(page, 'w', 30);
  expectFinite(await state(page), 'walking in a different world');
  expect(errors).toEqual([]);
});

test('every quality preset renders a complete scene', async ({ page }) => {
  for (const quality of ['low', 'medium', 'high']) {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`/?quality=${quality}&autostart=1&nointro=1`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__GAME_READY__ === true || window.__GAME_ERROR__, null, { timeout: 150000 });
    expect(await page.evaluate(() => window.__GAME_ERROR__ || null), `quality=${quality}`).toBeNull();
    await advanceFrames(page, 15);

    const stats = await page.evaluate(() => window.__GAME__.grabFrameStats());
    expect(stats.stdDev, `quality=${quality} rendered a flat frame`).toBeGreaterThan(6);
    const s = await state(page);
    expect(s.triangles, `quality=${quality} drew almost nothing`).toBeGreaterThan(60000);
    expect(errors, `quality=${quality}: ${errors.join(' | ')}`).toEqual([]);
  }
});
