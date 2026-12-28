import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.LOOM_WEBSITE_TEST_PORT ?? 4327);
const baseURL = `http://127.0.0.1:${port}`;

// The tests read the production build in dist/, which `pnpm test` makes first.
export default defineConfig({
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  globalTimeout: 180_000,
  projects: [{ name: 'chromium', use: devices['Desktop Chrome'] }],
  testDir: 'tests',
  expect: { timeout: 3000 },
  timeout: 10_000,
  use: { actionTimeout: 3000, baseURL, trace: 'retain-on-failure' },
  webServer: {
    // --ignore-lock keeps the server in the foreground, where Playwright can stop it.
    command: `pnpm run preview --port ${port} --ignore-lock`,
    reuseExistingServer: false,
    timeout: 30_000,
    url: baseURL,
  },
  workers: 3,
});
