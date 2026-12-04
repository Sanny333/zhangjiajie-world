import { defineConfig, devices } from '@playwright/test';

/**
 * The game is rendered headlessly by SwiftShader, which is perhaps two orders
 * of magnitude slower than a real GPU. Timeouts are generous accordingly, and
 * the suite runs single-file so the software rasteriser is not fighting itself.
 */
export default defineConfig({
  testDir: './tests/e2e',
  // The valley now carries well over a hundred thousand trees, and the
  // software rasteriser these tests run on manages only a few frames a
  // second. The budget is generous for that reason, not because anything
  // here is slow on a real GPU.
  timeout: 420000,
  expect: { timeout: 30000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 720, height: 450 },
    actionTimeout: 20000,
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run preview',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: true,
    timeout: 120000,
  },
});
