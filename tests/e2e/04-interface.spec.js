import { test, expect } from '@playwright/test';
import { launchGame, state, advanceFrames, holdKey } from './helpers.js';

test('the HUD reports the mode, altitude and position, and tracks changes', async ({ page }) => {
  await launchGame(page);

  await expect(page.locator('#mode-cn')).toHaveText('步行');
  await expect(page.locator('#mode-en')).toHaveText('ON FOOT');

  await page.keyboard.press('f');
  await expect(page.locator('#mode-cn')).toHaveText('御剑');
  await expect(page.locator('#mode-en')).toHaveText('SWORD FLIGHT');
  await expect(page.locator('#mode')).toHaveClass(/flying/);

  await holdKey(page, 'Space', 40);
  const alt = await page.locator('#v-alt').textContent();
  expect(parseInt(alt, 10), `altitude read "${alt}"`).toBeGreaterThan(8);

  const s = await state(page);
  const pos = await page.locator('#v-pos').textContent();
  const [hx, hz] = pos.split(',').map((v) => parseInt(v.trim().replace('−', '-'), 10));
  expect(Math.abs(hx - Math.round(s.x))).toBeLessThanOrEqual(3);
  expect(Math.abs(hz - Math.round(s.z))).toBeLessThanOrEqual(3);

  await page.keyboard.press('f');
  await expect(page.locator('#mode-cn')).toHaveText('步行');
});

test('H opens and closes the controls panel', async ({ page }) => {
  await launchGame(page);
  const help = page.locator('#help');
  await expect(help).toBeHidden();

  await page.keyboard.press('h');
  await expect(help).toBeVisible();
  await expect(help).toContainText('御剑');
  await expect(help).toContainText('Summon or dismiss the flying sword');

  await page.keyboard.press('h');
  await expect(help).toBeHidden();

  // Escape closes it too.
  await page.keyboard.press('h');
  await expect(help).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
});

test('P hides the interface for photo mode and restores it', async ({ page }) => {
  await launchGame(page);
  const ui = page.locator('#ui');
  await expect(ui).not.toHaveClass(/hidden/);
  await page.keyboard.press('p');
  await expect(ui).toHaveClass(/hidden/);
  await page.keyboard.press('p');
  await expect(ui).not.toHaveClass(/hidden/);
});

test('R returns the player to the spawn clearing on foot', async ({ page }) => {
  const { errors } = await launchGame(page);
  const origin = await state(page);

  await page.keyboard.press('f');
  await page.waitForFunction(() => window.__GAME__.state.mode === 'flying');
  await holdKey(page, 'Space', 30);
  await holdKey(page, 'w', 40, ['Shift']);

  const away = await state(page);
  expect(Math.hypot(away.x - origin.x, away.z - origin.z)).toBeGreaterThan(20);

  await page.keyboard.press('r');
  await page.waitForFunction(() => window.__GAME__.state.mode === 'ground', null, { timeout: 30000 });
  await page.waitForFunction(() => window.__GAME__.state.grounded === true, null, { timeout: 60000 });

  const back = await state(page);
  expect(Math.hypot(back.x - origin.x, back.z - origin.z), 'did not return to spawn')
    .toBeLessThan(2);
  expect(errors).toEqual([]);
});

test('the quality settings can be switched while playing', async ({ page }) => {
  const { errors } = await launchGame(page);
  for (const key of ['3', '1', '2']) {
    await page.keyboard.press(key);
    await advanceFrames(page, 8);
    const s = await state(page);
    expect(s.triangles, `nothing rendered at quality ${key}`).toBeGreaterThan(50000);
  }
  expect(errors, `console errors: ${errors.join(' | ')}`).toEqual([]);
});

test('M mutes and unmutes without breaking the frame loop', async ({ page }) => {
  const { errors } = await launchGame(page);
  await page.keyboard.press('m');
  await advanceFrames(page, 5);
  await expect(page.locator('#toast')).toContainText('muted');
  await page.keyboard.press('m');
  await advanceFrames(page, 5);
  expect(errors).toEqual([]);
});

test('the view survives being resized', async ({ page }) => {
  const { errors } = await launchGame(page);
  for (const [w, h] of [[480, 320], [1024, 640], [720, 450]]) {
    await page.setViewportSize({ width: w, height: h });
    await advanceFrames(page, 8);
    const stats = await page.evaluate(() => window.__GAME__.grabFrameStats());
    expect(stats.width, `canvas did not follow a ${w}x${h} resize`).toBeGreaterThan(w * 0.5);
    expect(stats.stdDev, 'the frame went flat after resizing').toBeGreaterThan(5);
  }
  expect(errors).toEqual([]);
});

test('the opening camera sweep plays and then hands over to the player', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low&autostart=1', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__GAME_READY__ === true, null, { timeout: 150000 });
  await advanceFrames(page, 10);

  expect((await state(page)).introActive, 'the intro never started').toBe(true);
  await page.waitForFunction(() => window.__GAME__.state.introActive === false, null, { timeout: 90000 });

  // Control returns to the player afterwards.
  const before = await state(page);
  await holdKey(page, 'w', 40);
  const after = await state(page);
  expect(Math.hypot(after.x - before.x, after.z - before.z), 'input is dead after the intro')
    .toBeGreaterThan(2);
  expect(errors).toEqual([]);
});

test('the mouse wheel changes the camera distance', async ({ page }) => {
  await launchGame(page);
  const near = await state(page);

  const box = await page.locator('#scene').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 120);
    await advanceFrames(page, 1);
  }
  await advanceFrames(page, 30);
  const far = await state(page);

  expect(far.wheelSeen, 'no wheel events reached the game').toBeGreaterThan(0);
  expect(far.zoomBias, 'the wheel did not change the zoom').toBeGreaterThan(1);

  const d0 = Math.hypot(near.camera.x - near.x, near.camera.y - near.y, near.camera.z - near.z);
  const d1 = Math.hypot(far.camera.x - far.x, far.camera.y - far.y, far.camera.z - far.z);
  expect(d1, `camera distance went from ${d0.toFixed(1)} to ${d1.toFixed(1)}`).toBeGreaterThan(d0 + 1);

  // And back in again.
  for (let i = 0; i < 10; i++) {
    await page.mouse.wheel(0, -120);
    await advanceFrames(page, 1);
  }
  await advanceFrames(page, 30);
  const back = await state(page);
  const d2 = Math.hypot(back.camera.x - back.x, back.camera.y - back.y, back.camera.z - back.z);
  expect(d2, `scrolling back in left the camera at ${d2.toFixed(1)}`).toBeLessThan(d1 - 1);
});
