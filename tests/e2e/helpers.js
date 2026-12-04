import { expect } from '@playwright/test';

export const GAME_URL = '/?quality=low&autostart=1&nointro=1';

/** Loads the game, fails loudly on any console or page error, returns a handle. */
export async function launchGame(page, query = GAME_URL) {
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

  await page.goto(query, { waitUntil: 'load' });
  await page.waitForFunction(
    () => window.__GAME_READY__ === true || window.__GAME_ERROR__,
    null,
    { timeout: 150000 }
  );

  const bootError = await page.evaluate(() => window.__GAME_ERROR__ || null);
  expect(bootError, 'the game reported a startup error').toBeNull();
  // Let the first frames settle.
  await advanceFrames(page, 10);
  return { errors };
}

export const state = (page) => page.evaluate(() => window.__GAME__.state);

/** Waits until the render loop has produced at least `n` more frames. */
export async function advanceFrames(page, n) {
  const start = await page.evaluate(() => window.__GAME__.state.frames);
  await page.waitForFunction(
    (target) => window.__GAME__.state.frames >= target,
    start + n,
    { timeout: 120000 }
  );
}

/** Holds a key down for a number of rendered frames, then releases it. */
export async function holdKey(page, key, frames, extraKeys = []) {
  for (const k of extraKeys) await page.keyboard.down(k);
  await page.keyboard.down(key);
  try {
    await advanceFrames(page, frames);
  } finally {
    await page.keyboard.up(key);
    for (const k of extraKeys) await page.keyboard.up(k);
  }
}

export function horizontalDistance(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function expectFinite(s, label = 'state') {
  for (const k of ['x', 'y', 'z', 'speed', 'flySpeed', 'yaw', 'pitch']) {
    expect(Number.isFinite(s[k]), `${label}.${k} was ${s[k]}`).toBe(true);
  }
}
