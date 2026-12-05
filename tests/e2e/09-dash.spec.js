import { test, expect } from '@playwright/test';
import { launchGame, advanceFrames, state, horizontalDistance, expectFinite } from './helpers.js';

/** Climb into clear air so a dash is not measured against a hillside. */
async function takeOff(page) {
  await page.keyboard.press('f');
  await advanceFrames(page, 40);
  // warp takes a full position; teleport only takes x and z and keeps you
  // on the ground, which would measure the dash against a hillside.
  await page.evaluate(() => window.__GAME__.warp(0, 300, 0));
  await advanceFrames(page, 10);
  expect((await state(page)).mode).toBe('flying');
}

test('Q throws a dash that covers real ground', async ({ page }) => {
  await launchGame(page);
  await takeOff(page);

  // Level the view so the lunge is horizontal and easy to measure.
  await page.evaluate(() => window.__GAME__.setLook(0, 0));
  await advanceFrames(page, 10);

  const before = await state(page);
  await page.keyboard.press('q');
  await advanceFrames(page, 2);

  const during = await page.evaluate(() => window.__GAME__.dashInfo());
  expect(during.active, 'the dash should be running').toBe(true);
  expect(during.cooldown).toBeGreaterThan(5);

  // Wait out the drive window.
  await page.waitForFunction(() => window.__GAME__.dashInfo().driving === false, null, { timeout: 30000 });
  const after = await state(page);

  const moved = horizontalDistance(before, after);
  expect(moved, 'a dash should cover at least 15 m').toBeGreaterThan(15);
  expectFinite(after, 'after the dash');
});

test('the dash is on a cooldown and cannot be spammed', async ({ page }) => {
  await launchGame(page);
  await takeOff(page);

  const first = await page.evaluate(() => window.__GAME__.dash());
  expect(first, 'the first dash should be accepted').toBe(true);
  await advanceFrames(page, 3);

  const second = await page.evaluate(() => window.__GAME__.dash());
  expect(second, 'a second dash during the cooldown must be refused').toBe(false);

  const info = await page.evaluate(() => window.__GAME__.dashInfo());
  expect(info.cooldown).toBeGreaterThan(4);
});

test('the dash goes where you are looking', async ({ page }) => {
  await launchGame(page);
  await takeOff(page);

  // Face along -X: forward is (-sin yaw, 0, -cos yaw), so yaw = +pi/2.
  await page.evaluate(() => window.__GAME__.setLook(Math.PI / 2, 0));
  await advanceFrames(page, 12);

  const before = await state(page);
  await page.evaluate(() => window.__GAME__.dash());
  await page.waitForFunction(() => window.__GAME__.dashInfo().driving === false, null, { timeout: 30000 });
  const after = await state(page);

  expect(after.x, 'the dash should carry the player toward -X').toBeLessThan(before.x - 10);
  expect(Math.abs(after.z - before.z), 'and barely sideways').toBeLessThan(12);
});

test('a dash on foot is a short lunge, not a launch', async ({ page }) => {
  await launchGame(page);
  const before = await state(page);
  expect(before.mode).toBe('ground');

  const ok = await page.evaluate(() => window.__GAME__.dash());
  expect(ok).toBe(true);
  await page.waitForFunction(() => window.__GAME__.dashInfo().driving === false, null, { timeout: 30000 });
  await advanceFrames(page, 20);

  const after = await state(page);
  const moved = horizontalDistance(before, after);
  expect(moved, 'the ground lunge should still move the player').toBeGreaterThan(2);
  expect(after.y, 'a dash must not fling the player skyward').toBeLessThan(before.y + 4);
  expectFinite(after, 'after a ground dash');
});

test('dashing repeatedly never produces a broken state', async ({ page }) => {
  await launchGame(page);
  await takeOff(page);

  for (let i = 0; i < 12; i++) {
    await page.evaluate(() => window.__GAME__.dash());
    await advanceFrames(page, 14);
    const s = await state(page);
    expectFinite(s, `dash attempt ${i}`);
  }

  const info = await page.evaluate(() => window.__GAME__.dashInfo());
  expect(Number.isFinite(info.cooldown)).toBe(true);
  expect(info.cooldown).toBeLessThanOrEqual(6.0001);
});
