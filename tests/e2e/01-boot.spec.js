import { test, expect } from '@playwright/test';
import { launchGame, state, advanceFrames, holdKey } from './helpers.js';

test('the world loads, builds, and renders without errors', async ({ page }) => {
  const { errors } = await launchGame(page);

  const stats = await page.evaluate(() => window.__GAME__.stats);
  // Deliberately fewer than the 260 this once asserted against. The columns
  // are erosional remnants of the ranges now, clustered on and around them
  // with a scattering of outliers, rather than a field of posts standing
  // out of rolling hills.
  expect(stats.pillars, 'no stone columns were generated').toBeGreaterThan(80);
  expect(stats.islands).toBe(16);
  expect(stats.waterfalls).toBeGreaterThan(0);
  expect(stats.lakes, 'no lakes').toBeGreaterThan(4);
  expect(stats.trails, 'no footpaths').toBeGreaterThan(5);
  expect(stats.trailKm).toBeGreaterThan(3);
  expect(stats.trees, 'no forest').toBeGreaterThan(30000);
  expect(stats.mushrooms, 'no luminous fungi').toBeGreaterThan(1000);
  expect(stats.bushes).toBeGreaterThan(1000);
  expect(stats.boulders).toBeGreaterThan(1000);
  expect(stats.songbirds, 'no birds').toBeGreaterThan(4);
  expect(stats.cranes).toBeGreaterThan(3);
  expect(stats.sparkles, 'no spore sparkles').toBeGreaterThan(500);

  await advanceFrames(page, 20);
  const s = await state(page);
  expect(s.frames).toBeGreaterThan(20);
  expect(s.drawCalls, 'almost nothing was submitted to the GPU').toBeGreaterThan(40);
  expect(s.triangles, 'the scene looks empty').toBeGreaterThan(100000);

  expect(errors, `console errors: ${errors.join(' | ')}`).toEqual([]);
});

test('the rendered frame is a real image, not a blank canvas', async ({ page }) => {
  await launchGame(page);
  await advanceFrames(page, 25);

  // Read the pixels back from inside the render loop - sampling the canvas
  // from outside returns black, because WebGL releases the drawing buffer
  // once the frame has been presented.
  const stats = await page.evaluate(() => window.__GAME__.grabFrameStats());
  expect(stats.error).toBeUndefined();
  expect(stats.samples).toBeGreaterThan(1000);

  expect(stats.mean, 'the frame is black').toBeGreaterThan(12);
  expect(stats.mean, 'the frame is blown out to white').toBeLessThan(245);
  expect(stats.stdDev, 'the frame is a flat colour - nothing drew').toBeGreaterThan(8);
  expect(stats.distinctColours, 'too few distinct colours to be a scene').toBeGreaterThan(12);
});

test('the player starts on solid ground at the spawn clearing', async ({ page }) => {
  await launchGame(page);
  const s = await state(page);
  expect(s.mode).toBe('ground');
  expect(s.grounded).toBe(true);

  const ground = await page.evaluate(
    ([x, z]) => window.__GAME__.surfaceHeight(x, z),
    [s.x, s.z]
  );
  expect(Math.abs(s.y - ground), 'the player is not resting on the ground').toBeLessThan(0.1);
  expect(s.y).toBeGreaterThan(2);
});

test('the title screen is shown and can be entered', async ({ page }) => {
  // Without autostart the loading screen must appear and the button must work.
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low&nointro=1', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__GAME_READY__ === true, null, { timeout: 150000 });

  const enter = page.locator('#enter');
  await expect(enter).toBeVisible();
  await expect(page.locator('#loader')).toBeVisible();

  await enter.click();
  await expect(page.locator('#loader')).toBeHidden();
  await page.waitForFunction(() => window.__GAME__.started === true);
  expect(errors).toEqual([]);
});

test('the waterfalls hang on the rock face rather than inside it', async ({ page }) => {
  await launchGame(page);

  const count = await page.evaluate(() => window.__GAME__.waterfallCount());
  expect(count, 'no waterfalls were built').toBeGreaterThan(0);

  for (let i = 0; i < count; i++) {
    const f = await page.evaluate((n) => window.__GAME__.waterfall(n), i);
    expect(f.drop, `waterfall ${i} only drops ${f.drop} m`).toBeGreaterThan(70);
    expect(f.width).toBeGreaterThan(3);
    expect(f.topY).toBeGreaterThan(f.y + 70);
  }

  // The columns are much wider at the foot than at the summit, so a curtain
  // hung at a fixed radius disappears inside the rock. Every vertex must sit
  // outside the column surface at its own height.
  const clearance = await page.evaluate(() => window.__GAME__.waterfallClearance());
  expect(clearance, `a waterfall is ${(-clearance).toFixed(1)} m inside its column`)
    .toBeGreaterThan(0);
  expect(clearance, 'the water is floating well away from the rock').toBeLessThan(3.5);
});

test('the complete default player path: title screen, intro, walk, then fly', async ({ page }) => {
  // No autostart and no skipped intro: exactly what a player gets.
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

  await page.goto('/?quality=low', { waitUntil: 'load' });
  await page.waitForFunction(
    () => window.__GAME_READY__ === true || window.__GAME_ERROR__,
    null,
    { timeout: 150000 }
  );
  expect(await page.evaluate(() => window.__GAME_ERROR__ || null)).toBeNull();

  await expect(page.locator('#enter')).toBeVisible();
  await page.locator('#enter').click();
  await expect(page.locator('#loader')).toBeHidden();

  // The opening sweep runs, then control passes to the player.
  await page.waitForFunction(() => window.__GAME__.state.introActive === true, null, { timeout: 30000 });
  await page.waitForFunction(() => window.__GAME__.state.introActive === false, null, { timeout: 90000 });

  // Walk.
  const beforeWalk = await state(page);
  await holdKey(page, 'w', 40);
  const afterWalk = await state(page);
  const walked = Math.hypot(afterWalk.x - beforeWalk.x, afterWalk.z - beforeWalk.z);
  expect(walked, 'could not walk after the intro').toBeGreaterThan(2);
  expect(afterWalk.grounded).toBe(true);

  // Summon the sword and fly.
  await page.keyboard.press('f');
  await page.waitForFunction(() => window.__GAME__.state.mode === 'flying', null, { timeout: 30000 });
  await holdKey(page, 'Space', 40);
  await holdKey(page, 'w', 40, ['Shift']);

  const flown = await state(page);
  expect(flown.mode).toBe('flying');
  expect(flown.altitude, 'never gained altitude').toBeGreaterThan(8);
  expect(
    Math.hypot(flown.x - afterWalk.x, flown.z - afterWalk.z),
    'never flew anywhere'
  ).toBeGreaterThan(20);

  // And come back down.
  await page.keyboard.press('f');
  await page.waitForFunction(
    () => window.__GAME__.state.mode === 'ground' || window.__GAME__.state.grounded,
    null,
    { timeout: 60000 }
  );

  const stats = await page.evaluate(() => window.__GAME__.grabFrameStats());
  expect(stats.stdDev, 'the view went flat by the end of the session').toBeGreaterThan(6);
  expect(errors, `console errors: ${errors.join(' | ')}`).toEqual([]);
});
