import { test, expect } from '@playwright/test';
import { launchGame, state, advanceFrames, holdKey, horizontalDistance } from './helpers.js';

test('footpaths are painted onto the ground where the trail network runs', async ({ page }) => {
  await launchGame(page);

  // The mask itself must be a path network, not a wash over the whole valley.
  const info = await page.evaluate(() => window.__GAME__.trailInfo());
  expect(info.paths).toBeGreaterThan(5);
  expect(info.maskPeak, 'the trail field is empty').toBeGreaterThan(200);
  expect(
    info.maskNonZeroFraction,
    `trails touch ${(info.maskNonZeroFraction * 100).toFixed(1)}% of the valley`
  ).toBeLessThan(0.2);

  // And the painting has to actually change what you see. Comparing two
  // viewpoints cannot show that — where the camera happens to point swamps
  // the measurement — so instead switch the effect off at a fixed camera.
  const spot = await page.evaluate(() => {
    const g = window.__GAME__;
    const p = g.openTrailSpots(6)[0];
    g.teleport(p.x, p.z);
    g.setLook(p.heading, -1.15); // look down at the ground
    return { x: p.x, z: p.z, proximity: g.trailAt(p.x, p.z) };
  });
  expect(spot.proximity, 'the chosen spot is not actually on a path').toBeGreaterThan(0.8);
  await advanceFrames(page, 25);

  const painted = await page.evaluate(() => window.__GAME__.grabFrameStats());
  const applied = await page.evaluate(() => window.__GAME__.setTrailPaint(false));
  expect(applied.touched, 'the terrain shader has no trail painting in it').toBeGreaterThan(0);
  await advanceFrames(page, 10);
  const bare = await page.evaluate(() => window.__GAME__.grabFrameStats());
  await page.evaluate(() => window.__GAME__.setTrailPaint(true));

  // Bare earth is warmer than the forest floor: more red relative to green.
  const withPath = painted.meanR / Math.max(1, painted.meanG);
  const without = bare.meanR / Math.max(1, bare.meanG);
  expect(
    withPath,
    `with the path painted ${withPath.toFixed(3)}, without it ${without.toFixed(3)}`
  ).toBeGreaterThan(without * 1.03);
});

test('the forest draws at several levels of detail at once', async ({ page }) => {
  await launchGame(page);
  await page.evaluate(() => {
    const g = window.__GAME__;
    const p = g.openTrailSpots(6)[0];
    g.teleport(p.x, p.z);
    g.setLook(p.heading, 0.02);
  });
  await advanceFrames(page, 30);

  const levels = await page.evaluate(() => window.__GAME__.forestLevels());
  const counts = levels.rows.map((r) => r.count);
  const used = counts.filter((c) => c > 0).length;
  expect(used, `only ${used} levels of detail in use: ${counts}`).toBeGreaterThanOrEqual(3);

  // Detail is spent where it shows: a handful of trees close, thousands far.
  expect(counts[0], 'no trees at full detail').toBeGreaterThan(0);
  expect(counts[3], 'nothing on the far horizon').toBeGreaterThan(counts[0]);
  expect(counts[0], 'far too many trees at full detail').toBeLessThan(900);

  // And the whole forest fits in a sane triangle budget.
  expect(levels.kTotal, `the forest costs ${levels.kTotal}k triangles`).toBeLessThan(1800);

  const forest = await page.evaluate(() => window.__GAME__.forestInfo());
  expect(forest.trees).toBeGreaterThan(30000);
  // Hundreds of thousands of trees, two dozen draw calls.
  const s = await state(page);
  expect(s.drawCalls, `${s.drawCalls} draw calls`).toBeLessThan(900);
});

test('ground cover stays rooted to the world as the player walks', async ({ page }) => {
  await launchGame(page);
  await page.evaluate(() => {
    const g = window.__GAME__;
    const p = g.openTrailSpots(6)[1];
    g.teleport(p.x, p.z);
    g.setLook(p.heading, 0.05);
  });
  await advanceFrames(page, 14);

  const before = await page.evaluate(() => window.__GAME__.coverSample(1, 400));
  expect(before.length, 'no ground cover placed').toBeGreaterThan(40);

  await holdKey(page, 'w', 40);
  await advanceFrames(page, 10);
  const after = await page.evaluate(() => window.__GAME__.coverSample(1, 400));

  const key = (p) => `${p[0]},${p[2]}`;
  const afterSet = new Set(after.map(key));
  const beforeMap = new Map(before.map((p) => [key(p), p]));

  let survived = 0;
  for (const [k, p] of beforeMap) {
    if (!afterSet.has(k)) continue;
    survived++;
    const match = after.find((q) => key(q) === k);
    expect(match[1], `plant at ${k} changed height`).toBe(p[1]);
  }
  expect(
    survived,
    `only ${survived} of ${before.length} plants were still in the same place after walking`
  ).toBeGreaterThan(before.length * 0.35);

  const moved = await state(page);
  expect(moved.grounded).toBe(true);
});

test('the birds fly, and stay out of the ground', async ({ page }) => {
  await launchGame(page);
  const stats = await page.evaluate(() => window.__GAME__.stats);
  expect(stats.cranes).toBeGreaterThan(3);
  expect(stats.flockBirds).toBeGreaterThan(10);
  expect(stats.songbirds).toBeGreaterThan(4);

  const first = await page.evaluate(() => window.__GAME__.birdSpots());
  expect(first.length, 'no birds in the scene').toBeGreaterThan(20);
  await advanceFrames(page, 40);
  const second = await page.evaluate(() => window.__GAME__.birdSpots());

  let moved = 0;
  for (let i = 0; i < Math.min(first.length, second.length); i++) {
    const d = Math.hypot(
      second[i].x - first[i].x,
      second[i].y - first[i].y,
      second[i].z - first[i].z
    );
    if (d > 0.3) moved++;
  }
  expect(moved, `only ${moved} of ${first.length} birds moved`).toBeGreaterThan(first.length * 0.5);

  // None of them should be underground.
  const sunk = await page.evaluate(() => {
    const g = window.__GAME__;
    return g.birdSpots().filter((b) => b.y < g.surfaceHeight(b.x, b.z) - 1).length;
  });
  expect(sunk, `${sunk} birds are below the ground`).toBe(0);
});

test('the lakes hold water you can fly over', async ({ page }) => {
  await launchGame(page);
  const lake = await page.evaluate(() => window.__GAME__.lake(0));
  expect(lake).not.toBeNull();
  expect(lake.radius).toBeGreaterThan(20);

  // The bed is below the surface, and the shore is above it.
  const probe = await page.evaluate((L) => {
    const g = window.__GAME__;
    let spilling = 0;
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const h = g.surfaceHeight(L.x + Math.cos(a) * L.radius * 1.1, L.z + Math.sin(a) * L.radius * 1.1);
      if (h < L.level) spilling++;
    }
    return { bed: g.surfaceHeight(L.x, L.z), spilling };
  }, lake);
  expect(lake.level - probe.bed, 'the lake has no depth').toBeGreaterThan(2);
  expect(probe.spilling, 'the lake spills over its shore').toBeLessThan(4);

  // Hover above it and confirm there is something blue down there.
  await page.evaluate((L) => {
    const g = window.__GAME__;
    g.toggleFlight();
    g.warp(L.x, L.level + 55, L.z);
    g.setLook(0, -1.25);
  }, lake);
  await advanceFrames(page, 25);
  const overWater = await page.evaluate(() => window.__GAME__.grabFrameStats());

  await page.evaluate((L) => {
    const g = window.__GAME__;
    g.warp(L.x + 420, L.level + 55, L.z + 420);
    g.setLook(0, -1.25);
  }, lake);
  await advanceFrames(page, 25);
  const overLand = await page.evaluate(() => window.__GAME__.grabFrameStats());

  const wetness = overWater.meanB / Math.max(1, overWater.meanG);
  const dryness = overLand.meanB / Math.max(1, overLand.meanG);
  expect(
    wetness,
    `blue over the lake ${wetness.toFixed(3)} vs over the forest ${dryness.toFixed(3)}`
  ).toBeGreaterThan(dryness * 1.05);
});

test('a trail can actually be followed on foot', async ({ page }) => {
  await launchGame(page);
  const start = await page.evaluate(() => {
    const g = window.__GAME__;
    const p = g.openTrailSpots(6)[0];
    g.teleport(p.x, p.z);
    g.setLook(p.heading, 0.03);
    return { x: p.x, z: p.z };
  });
  await advanceFrames(page, 12);

  let onPath = 0;
  let samples = 0;
  for (let leg = 0; leg < 6; leg++) {
    await holdKey(page, 'w', 18);
    const s = await state(page);
    const proximity = await page.evaluate(([x, z]) => window.__GAME__.trailAt(x, z), [s.x, s.z]);
    samples++;
    if (proximity > 0.45) onPath++;
    expect(Number.isFinite(s.x + s.y + s.z)).toBe(true);
  }

  const end = await state(page);
  expect(horizontalDistance(start, end), 'did not get anywhere').toBeGreaterThan(15);
  expect(onPath, `wandered off the path on ${samples - onPath} of ${samples} legs`)
    .toBeGreaterThanOrEqual(Math.ceil(samples * 0.5));
});
