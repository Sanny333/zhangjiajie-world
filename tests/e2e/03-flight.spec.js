import { test, expect } from '@playwright/test';
import { launchGame, state, holdKey, advanceFrames, horizontalDistance, expectFinite } from './helpers.js';

const flying = (page) => page.waitForFunction(() => window.__GAME__.state.mode === 'flying', null, { timeout: 60000 });

test('F summons the sword and the character takes to the air', async ({ page }) => {
  await launchGame(page);
  const before = await state(page);
  expect(before.mode).toBe('ground');

  await page.keyboard.press('f');
  await flying(page);

  // The blade takes a moment to come fully to hand.
  await advanceFrames(page, 25);
  const s = await state(page);
  expect(s.mode).toBe('flying');
  expect(s.charge, 'the sword never fully materialised').toBeGreaterThan(0.7);
  expect(s.y, 'the character did not leave the ground').toBeGreaterThan(before.y + 1);
  expect(s.grounded).toBe(false);
});

test('Space climbs and C descends while flying', async ({ page }) => {
  await launchGame(page);
  await page.keyboard.press('f');
  await flying(page);
  await advanceFrames(page, 10);

  const low = await state(page);
  await holdKey(page, 'Space', 45);
  const high = await state(page);
  expect(high.y - low.y, `only climbed ${(high.y - low.y).toFixed(1)} m`).toBeGreaterThan(10);

  await holdKey(page, 'c', 45);
  const down = await state(page);
  expect(down.y, 'C did not bring the character back down').toBeLessThan(high.y - 5);
  expectFinite(down, 'after climbing and descending');
});

test('flight follows where you look: pitch up to climb, down to dive', async ({ page }) => {
  await launchGame(page);
  await page.keyboard.press('f');
  await flying(page);
  await holdKey(page, 'Space', 40); // get clear of the trees first

  // Look up, then fly forward.
  await page.evaluate(() => window.__GAME__.setLook(Math.PI, 0.75));
  await advanceFrames(page, 4);
  const a = await state(page);
  await holdKey(page, 'w', 40);
  const b = await state(page);
  expect(b.y - a.y, `pitching up gained only ${(b.y - a.y).toFixed(1)} m`).toBeGreaterThan(8);

  // Look down, fly forward, lose height.
  await page.evaluate(() => window.__GAME__.setLook(Math.PI, -0.8));
  await advanceFrames(page, 4);
  const c = await state(page);
  await holdKey(page, 'w', 40);
  const d = await state(page);
  expect(d.y, 'pitching down did not dive').toBeLessThan(c.y - 5);
});

test('Shift boosts the flight speed', async ({ page }) => {
  await launchGame(page);
  await page.keyboard.press('f');
  await flying(page);

  // Measure in open sky, well above the tallest column, so the run cannot be
  // cut short by clipping a rock face.
  await page.evaluate(() => {
    const g = window.__GAME__;
    g.warp(0, 620, 0);
    g.setLook(Math.PI, 0.0);
  });
  await advanceFrames(page, 6);

  await page.keyboard.down('w');
  try {
    await advanceFrames(page, 50);
    const cruise = (await state(page)).flySpeed;
    await page.keyboard.down('Shift');
    await advanceFrames(page, 60);
    const boosted = (await state(page)).flySpeed;
    await page.keyboard.up('Shift');

    expect(cruise, `cruise speed was ${cruise.toFixed(1)} m/s`).toBeGreaterThan(40);
    expect(cruise).toBeLessThan(60);
    expect(boosted, `boost (${boosted.toFixed(1)}) was no faster than cruise (${cruise.toFixed(1)})`)
      .toBeGreaterThan(cruise * 1.4);
  } finally {
    await page.keyboard.up('w');
  }
});

test('grazing a column slides along it instead of stopping dead', async ({ page }) => {
  await launchGame(page);

  const idx = await page.evaluate(() => {
    const g = window.__GAME__;
    const i = g.tallestPillar();
    const p = g.pillar(i);
    g.toggleFlight();
    // Offset sideways by most of the column's radius so the flight path clips
    // its flank rather than hitting it square on.
    g.warp(p.x + 150, p.topY * 0.5, p.z + p.radius * 0.75);
    g.setLook(Math.PI / 2, 0); // forward = (-sin yaw, 0, -cos yaw) = -X
    return i;
  });
  await advanceFrames(page, 8);

  await page.keyboard.down('w');
  await page.keyboard.down('Shift');
  let worst = Infinity;
  try {
    for (let i = 0; i < 22; i++) {
      await advanceFrames(page, 4);
      const clear = await page.evaluate((n) => window.__GAME__.pillarClearance(n), idx);
      if (Number.isFinite(clear)) worst = Math.min(worst, clear);
    }
  } finally {
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
  }

  // Contact is counted inside the physics step, so a single-frame scrape at
  // 100 m/s cannot slip between polls.
  const s = await state(page);
  expect(s.contactCount, 'the flight path never touched the column').toBeGreaterThan(0);
  expect(worst, `ended up ${(-worst).toFixed(2)} m inside the rock`).toBeGreaterThan(-0.4);
  expect(
    s.speedOnContact,
    `speed collapsed to ${s.speedOnContact.toFixed(1)} m/s on contact`
  ).toBeGreaterThan(15);
});

test('flying covers real ground across the valley', async ({ page }) => {
  await launchGame(page);
  await page.keyboard.press('f');
  await flying(page);
  await holdKey(page, 'Space', 40);
  await page.evaluate(() => window.__GAME__.setLook(Math.PI, 0.0));
  await advanceFrames(page, 4);

  const a = await state(page);
  await holdKey(page, 'w', 70, ['Shift']);
  const b = await state(page);
  const travelled = horizontalDistance(a, b);
  expect(travelled, `only travelled ${travelled.toFixed(1)} m`).toBeGreaterThan(60);

  const fx = -Math.sin(a.yaw);
  const fz = -Math.cos(a.yaw);
  expect(((b.x - a.x) * fx + (b.z - a.z) * fz) / travelled).toBeGreaterThan(0.7);
});

test('pressing F again dismisses the sword and the character comes down', async ({ page }) => {
  await launchGame(page);
  await page.keyboard.press('f');
  await flying(page);

  // Dismiss from a modest height, below the threshold where the blade would
  // come back on its own to catch the fall.
  await page.evaluate(() => {
    const g = window.__GAME__;
    const s = g.state;
    g.warp(s.x, g.surfaceHeight(s.x, s.z) + 9, s.z);
  });
  await advanceFrames(page, 6);

  await page.keyboard.press('f');
  await page.waitForFunction(() => window.__GAME__.state.mode === 'ground', null, { timeout: 60000 });
  await page.waitForFunction(() => window.__GAME__.state.grounded === true, null, { timeout: 90000 });

  const s = await state(page);
  expect(s.mode).toBe('ground');
  const ground = await page.evaluate(
    ([x, z, y]) => window.__GAME__.surfaceHeight(x, z, y + 1.2),
    [s.x, s.z, s.y]
  );
  expect(Math.abs(s.y - ground), 'did not settle onto the ground').toBeLessThan(0.3);

  await advanceFrames(page, 30);
  expect((await state(page)).charge, 'the sword is still drawn').toBeLessThan(0.3);
});

test('a stone column cannot be flown through, even at full boost', async ({ page }) => {
  await launchGame(page);

  const idx = await page.evaluate(() => {
    const g = window.__GAME__;
    const i = g.tallestPillar();
    const p = g.pillar(i);
    g.toggleFlight();
    // Line up level with the middle of the column, 150 m out, facing it.
    g.warp(p.x + 150, p.topY * 0.55, p.z);
    g.setLook(Math.PI / 2, 0); // forward = (-sin yaw, 0, -cos yaw) = -X
    return i;
  });
  await advanceFrames(page, 8);

  let worst = Infinity;
  await page.keyboard.down('w');
  await page.keyboard.down('Shift');
  try {
    for (let i = 0; i < 24; i++) {
      await advanceFrames(page, 5);
      const c = await page.evaluate((n) => window.__GAME__.pillarClearance(n), idx);
      if (c !== null && Number.isFinite(c)) worst = Math.min(worst, c);
    }
  } finally {
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
  }

  const s = await state(page);
  expect(s.contactCount, 'never actually reached the column - the test proves nothing')
    .toBeGreaterThan(0);
  expect(Number.isFinite(worst)).toBe(true);
  expect(worst, `flew ${(-worst).toFixed(2)} m inside the rock`).toBeGreaterThan(-0.4);
  expectFinite(s, 'after flying into a column');
});

test('the character can land on a column summit and stand there', async ({ page }) => {
  await launchGame(page);

  const target = await page.evaluate(() => {
    const g = window.__GAME__;
    const i = g.tallestPillar();
    const p = g.pillar(i);
    g.toggleFlight();
    g.warp(p.x, p.topY + 4, p.z);
    return { topY: p.topY, x: p.x, z: p.z };
  });
  await advanceFrames(page, 10);

  await page.keyboard.press('f'); // step off the blade
  await page.waitForFunction(() => window.__GAME__.state.grounded === true, null, { timeout: 60000 });

  const s = await state(page);
  expect(s.mode).toBe('ground');
  expect(Math.abs(s.y - target.topY), `landed at ${s.y.toFixed(1)} m, summit is ${target.topY.toFixed(1)} m`)
    .toBeLessThan(0.5);

  // And can walk about up there without falling straight off.
  await holdKey(page, 'w', 20);
  const after = await state(page);
  expect(after.y).toBeGreaterThan(target.topY - 12);
});

test('a long fall is caught by the sword instead of ending badly', async ({ page }) => {
  await launchGame(page);

  await page.evaluate(() => {
    const g = window.__GAME__;
    g.toggleFlight();
    g.warp(36, 420, 430);
  });
  await advanceFrames(page, 8);
  await page.keyboard.press('f'); // dismiss the sword, high above the valley
  await page.waitForFunction(() => window.__GAME__.state.mode === 'ground', null, { timeout: 30000 });

  // The blade should come back on its own before the ground arrives.
  await page.waitForFunction(() => window.__GAME__.state.mode === 'flying', null, { timeout: 120000 });
  const s = await state(page);
  const ground = await page.evaluate(
    ([x, z, y]) => window.__GAME__.surfaceHeight(x, z, y),
    [s.x, s.z, s.y]
  );
  expect(s.y, 'the catch happened below the ground').toBeGreaterThan(ground - 1);
  expectFinite(s, 'after being caught');
});

test('a floating island can be reached and landed on', async ({ page }) => {
  await launchGame(page);

  const isl = await page.evaluate(() => {
    const g = window.__GAME__;
    const s = g.island(0);
    g.toggleFlight();
    g.warp(s.x, s.deckY + 6, s.z);
    return s;
  });
  await advanceFrames(page, 10);

  await page.keyboard.press('f');
  await page.waitForFunction(() => window.__GAME__.state.grounded === true, null, { timeout: 60000 });

  const s = await state(page);
  expect(s.y, `landed at ${s.y.toFixed(1)} m, the deck is at ${isl.deckY.toFixed(1)} m`)
    .toBeGreaterThan(isl.deckY - 1);
  expect(s.y).toBeLessThan(isl.deckY + 4);
});

test('the sky has a ceiling and the valley has an edge', async ({ page }) => {
  await launchGame(page);
  await page.keyboard.press('f');
  await flying(page);

  await page.evaluate(() => window.__GAME__.warp(0, 870, 0));
  await holdKey(page, 'Space', 60, ['Shift']);
  expect((await state(page)).y, 'flew past the ceiling').toBeLessThan(905);

  await page.evaluate(() => window.__GAME__.warp(1400, 300, 0));
  await page.evaluate(() => window.__GAME__.setLook(-Math.PI / 2, 0));
  await holdKey(page, 'w', 80, ['Shift']);
  const s = await state(page);
  expect(Math.hypot(s.x, s.z), 'escaped the valley').toBeLessThan(1500);
  expectFinite(s, 'at the boundary');
});
