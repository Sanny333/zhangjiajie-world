import { test, expect } from '@playwright/test';
import { launchGame, state, advanceFrames, holdKey, horizontalDistance, expectFinite } from './helpers.js';

test('the wood is solid: you cannot walk through a trunk', async ({ page }) => {
  const { errors } = await launchGame(page);

  const info = await page.evaluate(() => window.__GAME__.obstacleInfo());
  expect(info.count, 'nothing in the world is solid').toBeGreaterThan(30000);

  // Walk into the forest, off the path, and never end up inside anything.
  await page.evaluate(() => {
    const g = window.__GAME__;
    const p = g.openTrailSpots(8)[0];
    g.teleport(p.x, p.z);
    g.setLook(p.heading + 1.5, 0); // turn off the path, into the trees
  });
  await advanceFrames(page, 10);

  let insideCount = 0;
  for (let i = 0; i < 10; i++) {
    await holdKey(page, 'w', 14, ['Shift']);
    const s = await state(page);
    const inside = await page.evaluate(
      ([x, z, y]) => window.__GAME__.blockedAt(x, z, y),
      [s.x, s.z, s.y]
    );
    if (inside) insideCount++;
    expectFinite(s, `walking into the wood, leg ${i}`);
  }
  expect(insideCount, `ended up inside a trunk on ${insideCount} of 10 legs`).toBe(0);
  expect(errors, `console errors: ${errors.join(' | ')}`).toEqual([]);
});

test('a trunk stops you, and you can still get around it', async ({ page }) => {
  await launchGame(page);

  // Put the player a few metres from a known trunk and walk straight at it.
  const setup = await page.evaluate(() => {
    const g = window.__GAME__;
    const p = g.openTrailSpots(8)[1];
    // Find a solid thing near the path to aim at.
    for (let r = 6; r < 40; r += 2) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const x = p.x + Math.cos(a) * r;
        const z = p.z + Math.sin(a) * r;
        const y = g.surfaceHeight(x, z);
        if (!g.blockedAt(x, z, y)) continue;
        // Stand off from it and face it.
        const sx = p.x + Math.cos(a) * (r + 7);
        const sz = p.z + Math.sin(a) * (r + 7);
        if (g.blockedAt(sx, sz, g.surfaceHeight(sx, sz))) continue;
        g.teleport(sx, sz);
        g.setLook(Math.atan2(-(x - sx), -(z - sz)), 0);
        return { target: { x, z }, start: { x: sx, z: sz } };
      }
    }
    return null;
  });
  expect(setup, 'found nothing solid to walk into').not.toBeNull();
  await advanceFrames(page, 10);

  await holdKey(page, 'w', 70);
  const stopped = await state(page);
  const gap = horizontalDistance(stopped, setup.target);
  expect(gap, `walked to within ${gap.toFixed(2)} m of the obstacle's centre`).toBeGreaterThan(0.3);
  expect(
    await page.evaluate(([x, z, y]) => window.__GAME__.blockedAt(x, z, y), [stopped.x, stopped.z, stopped.y]),
    'came to rest inside the obstacle'
  ).toBe(false);

  // Strafing round it must still work — blocked is not stuck.
  const before = await state(page);
  await holdKey(page, 'd', 40);
  const after = await state(page);
  expect(horizontalDistance(before, after), 'could not move sideways past the obstacle')
    .toBeGreaterThan(1.5);
});

test('leaves and undergrowth are not solid', async ({ page }) => {
  await launchGame(page);

  // High in a crown, clear of the trunk, there should be nothing solid —
  // the canopy is something you fly and push through.
  const open = await page.evaluate(() => {
    const g = window.__GAME__;
    let solid = 0;
    let tested = 0;
    for (let i = 0; i < 400; i++) {
      const p = g.openTrailSpots(8)[i % 8];
      const a = (i / 400) * Math.PI * 2;
      const x = p.x + Math.cos(a) * (14 + (i % 11));
      const z = p.z + Math.sin(a) * (14 + (i % 11));
      const y = g.surfaceHeight(x, z);
      tested++;
      // Eight metres up is canopy, not trunk, for most trees.
      if (g.blockedAt(x, z, y + 8)) solid++;
    }
    return { tested, solid };
  });
  expect(open.tested).toBeGreaterThan(100);
  // Some tall trunks reach that high; most of the canopy must not be solid.
  expect(open.solid / open.tested, 'the canopy is solid').toBeLessThan(0.35);
});

test('the footpaths are walkable end to end', async ({ page }) => {
  await launchGame(page);

  const report = await page.evaluate(() => {
    const g = window.__GAME__;
    const spots = g.openTrailSpots(40);
    let steep = 0;
    let onSolid = 0;
    for (const s of spots) {
      // Nothing solid should sit on the path itself.
      if (g.blockedAt(s.x, s.z, s.y)) onSolid++;
      // And the ground either side of the path should not be a cliff.
      const ahead = g.surfaceHeight(s.x + Math.sin(s.heading) * -6, s.z + Math.cos(s.heading) * -6);
      if (Math.abs(ahead - s.y) / 6 > 0.6) steep++;
    }
    return { spots: spots.length, steep, onSolid, maskAtSpawn: g.trailAt(g.state.x, g.state.z) };
  });

  expect(report.spots).toBeGreaterThan(20);
  expect(report.onSolid, `${report.onSolid} path points have something solid on them`).toBe(0);
  expect(report.steep, `${report.steep} path points run over a drop`).toBe(0);
  // And the player does not start on one.
  expect(report.maskAtSpawn, 'the spawn clearing is paved').toBeLessThan(0.1);
});

test('a boulder in the open is solid, and can be walked around', async ({ page }) => {
  await launchGame(page);
  const found = await page.evaluate(() => {
    const g = window.__GAME__;
    const p = g.openTrailSpots(8)[0];
    for (let r = 8; r < 60; r += 2) {
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        const x = p.x + Math.cos(a) * r;
        const z = p.z + Math.sin(a) * r;
        const y = g.surfaceHeight(x, z);
        if (g.blockedAt(x, z, y)) return { x, z, y };
      }
    }
    return null;
  });
  expect(found, 'nothing solid anywhere near the path').not.toBeNull();

  // Standing where it is must be impossible; a step away must be fine.
  const clearAround = await page.evaluate((o) => {
    const g = window.__GAME__;
    let open = 0;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const x = o.x + Math.cos(a) * 6;
      const z = o.z + Math.sin(a) * 6;
      if (!g.blockedAt(x, z, g.surfaceHeight(x, z))) open++;
    }
    return open;
  }, found);
  expect(clearAround, 'the obstacle has no way round it').toBeGreaterThan(6);
});
