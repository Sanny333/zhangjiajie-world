import { test, expect } from '@playwright/test';
import { launchGame, state, advanceFrames, holdKey, expectFinite } from './helpers.js';

/** Walks the player off the shore until they are swimming. */
async function wadeIn(page, lakeIndex = 0) {
  const shore = await page.evaluate((i) => {
    const g = window.__GAME__;
    const s = g.lakeShore(i);
    if (!s) return null;
    g.teleport(s.x, s.z);
    g.setLook(s.heading, 0);
    return s;
  }, lakeIndex);
  expect(shore, 'no dry shore found on this lake').not.toBeNull();
  await advanceFrames(page, 10);

  for (let i = 0; i < 10; i++) {
    await holdKey(page, 'w', 24);
    const w = await page.evaluate(() => window.__GAME__.waterInfo());
    if (w.mode === 'swimming') return { shore, water: w };
  }
  return { shore, water: await page.evaluate(() => window.__GAME__.waterInfo()) };
}

test('walking into a lake starts you swimming', async ({ page }) => {
  const { errors } = await launchGame(page);

  const onLand = await page.evaluate(() => window.__GAME__.waterInfo());
  expect(onLand.mode).toBe('ground');

  const { water } = await wadeIn(page);
  expect(water.mode, 'never started swimming').toBe('swimming');
  expect(water.swimLean, 'the body never laid out in the water').toBeGreaterThan(0.8);

  // Floating, not standing on the bottom.
  expect(water.depth, 'the water is too shallow to be swimming in').toBeGreaterThan(1.4);
  expect(water.submersion).toBeGreaterThan(0.3);
  expect(water.submersion).toBeLessThan(2.0);

  await expect(page.locator('#mode-en')).toHaveText('SWIMMING');
  await expect(page.locator('#mode-cn')).toHaveText('泅水');
  expect(errors, `console errors: ${errors.join(' | ')}`).toEqual([]);
});

test('the character lies prone in the water instead of standing upright', async ({ page }) => {
  await launchGame(page);
  const standing = await page.evaluate(() => window.__GAME__.characterPose());
  expect(Math.abs(standing.pitch), 'the character is not upright on land').toBeLessThan(0.1);

  await wadeIn(page);
  await advanceFrames(page, 20);
  const swimming = await page.evaluate(() => window.__GAME__.characterPose());
  // Roughly horizontal: a right angle from standing, give or take the lean
  // from climbing or diving.
  expect(swimming.pitch, `body pitch is only ${swimming.pitch.toFixed(2)} rad`).toBeGreaterThan(1.0);
  expect(swimming.pitch).toBeLessThan(2.1);
});

test('you can dive, and the view goes under with you', async ({ page }) => {
  await launchGame(page);
  await wadeIn(page);
  await holdKey(page, 'w', 70); // out into deeper water

  const floating = await page.evaluate(() => window.__GAME__.waterInfo());
  expect(floating.cameraSubmersion, 'the camera starts underwater').toBeLessThan(0.3);
  const aboveTint = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.getElementById('underwater')).opacity)
  );

  await holdKey(page, 'c', 80);
  const dived = await page.evaluate(() => window.__GAME__.waterInfo());
  expect(dived.mode).toBe('swimming');
  expect(dived.submersion, `only reached ${dived.submersion.toFixed(1)} m down`).toBeGreaterThan(2.5);
  expect(dived.cameraSubmersion, 'the camera stayed above the surface').toBeGreaterThan(0.6);

  const belowTint = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.getElementById('underwater')).opacity)
  );
  expect(belowTint, `tint went ${aboveTint} -> ${belowTint}`).toBeGreaterThan(aboveTint + 0.2);

  // And the frame actually looks like water: blue-green, not forest.
  const stats = await page.evaluate(() => window.__GAME__.grabFrameStats());
  expect(stats.meanB / Math.max(1, stats.meanR), 'the underwater view is not blue')
    .toBeGreaterThan(1.1);

  // Come back up.
  await holdKey(page, 'Space', 90);
  const surfaced = await page.evaluate(() => window.__GAME__.waterInfo());
  expect(surfaced.submersion, 'could not get back to the surface').toBeLessThan(1.4);
  expectFinite(await state(page), 'after surfacing');
});

test('the sword lifts you out of the water, and the water takes it back', async ({ page }) => {
  await launchGame(page);
  await wadeIn(page);

  await page.keyboard.press('f');
  await page.waitForFunction(() => window.__GAME__.state.mode === 'flying', null, { timeout: 40000 });
  await holdKey(page, 'Space', 50);
  const flying = await state(page);
  const surface = (await page.evaluate(() => window.__GAME__.waterInfo())).surface;
  expect(flying.y, 'the sword did not lift us clear of the water').toBeGreaterThan(surface + 2);

  // Dive the sword back into the lake: the blade is dismissed and you swim.
  await page.evaluate(() => {
    const g = window.__GAME__;
    const L = g.lakeSpot(0);
    g.warp(L.x, L.level + 12, L.z);
    g.setLook(0, -1.3);
  });
  await holdKey(page, 'w', 60, ['Shift']);
  await page.waitForFunction(() => window.__GAME__.state.mode === 'swimming', null, { timeout: 60000 });
  const back = await page.evaluate(() => window.__GAME__.waterInfo());
  expect(back.mode).toBe('swimming');
  expect((await state(page)).charge, 'the sword is still drawn underwater').toBeLessThan(0.4);
});

test('swimming back to the shore puts you on your feet', async ({ page }) => {
  await launchGame(page);
  const { shore } = await wadeIn(page);
  await holdKey(page, 'w', 60); // out into the lake

  // Turn round and swim back.
  await page.evaluate((s) => {
    const g = window.__GAME__;
    const st = g.state;
    g.setLook(Math.atan2(-(s.x - st.x), -(s.z - st.z)), 0);
  }, shore);
  await advanceFrames(page, 6);

  let landed = false;
  for (let i = 0; i < 12 && !landed; i++) {
    await holdKey(page, 'w', 26);
    landed = (await page.evaluate(() => window.__GAME__.waterInfo())).mode === 'ground';
  }
  expect(landed, 'could not get back out of the lake').toBe(true);

  await advanceFrames(page, 30);
  const s = await state(page);
  expect(s.mode).toBe('ground');
  const pose = await page.evaluate(() => window.__GAME__.characterPose());
  expect(Math.abs(pose.pitch), 'still lying prone on dry land').toBeLessThan(0.25);
});

test('there are fish in the water, and they stay in it', async ({ page }) => {
  await launchGame(page);
  const counts = await page.evaluate(() => window.__GAME__.fishInfo());
  expect(counts.schools, 'no shoals').toBeGreaterThan(8);
  expect(counts.fish, 'no fish').toBeGreaterThan(50);

  // Get in the water with them.
  await wadeIn(page);
  await holdKey(page, 'w', 60);
  await holdKey(page, 'c', 60);
  await advanceFrames(page, 20);

  const near = await page.evaluate(() => window.__GAME__.fishInfo());
  expect(near.visibleFish, 'no fish near the swimmer').toBeGreaterThan(10);

  // Drawn is not the same as seen. A fish sixty metres off in murky water is
  // invisible, which is what "I swam in the lakes and saw no fish" means.
  const sighting = await page.evaluate(() => {
    const g = window.__GAME__;
    const s = g.state;
    let nearest = Infinity;
    let within25 = 0;
    for (const school of g.sceneGroup('fish')) {
      if (!school.visible) continue;
      for (const f of school.children) {
        const d = Math.hypot(f.x - s.x, f.y - s.y, f.z - s.z);
        nearest = Math.min(nearest, d);
        if (d < 25) within25++;
      }
    }
    return { nearest, within25 };
  });
  expect(sighting.nearest, `the nearest fish is ${sighting.nearest.toFixed(0)} m away`)
    .toBeLessThan(35);
  expect(sighting.within25, 'no fish close enough to make out').toBeGreaterThan(0);

  // Every visible fish must be underwater and off the bed.
  const bad = await page.evaluate(() => {
    const g = window.__GAME__;
    const group = g.sceneGroup('fish');
    let aboveSurface = 0;
    let underBed = 0;
    let checked = 0;
    for (const school of group) {
      if (!school.visible) continue;
      for (const f of school.children) {
        checked++;
        if (f.y > g.waterSurfaceAt(f.x, f.z) + 0.05) aboveSurface++;
        if (f.y < g.terrainAt(f.x, f.z)) underBed++;
      }
    }
    return { checked, aboveSurface, underBed };
  });
  expect(bad.checked).toBeGreaterThan(0);
  expect(bad.aboveSurface, `${bad.aboveSurface} fish are out of the water`).toBe(0);
  expect(bad.underBed, `${bad.underBed} fish are inside the lake bed`).toBe(0);
});

test('the opening sweep never goes below the ground', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  // The real player path: title screen, then the cinematic.
  await page.goto('/?quality=low', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__GAME_READY__ === true, null, { timeout: 150000 });
  await page.locator('#enter').click();
  await page.waitForFunction(() => window.__GAME__.state.introActive === true, null, { timeout: 40000 });

  let samples = 0;
  let below = 0;
  let worst = 0;
  let minClearance = Infinity;

  for (let i = 0; i < 300; i++) {
    const s = await page.evaluate(() => {
      const g = window.__GAME__;
      const st = g.state;
      const c = st.camera;
      return {
        intro: st.introActive,
        clearance: c.y - g.surfaceHeight(c.x, c.z, c.y),
      };
    });
    samples++;
    if (s.clearance < 0) {
      below++;
      worst = Math.min(worst, s.clearance);
    }
    minClearance = Math.min(minClearance, s.clearance);
    if (!s.intro) break;
    await page.waitForTimeout(110);
  }

  expect(samples, 'the intro did not run').toBeGreaterThan(8);
  expect(below, `the camera went ${(-worst).toFixed(1)} m underground on ${below} samples`).toBe(0);
  expect(minClearance, 'the camera skimmed the ground').toBeGreaterThan(0.2);
  expect(errors).toEqual([]);
});
