import { defineConfig, devices } from '@playwright/test';
import { SAMPLE_DOCUMENT } from './lib/demo';

const PORT = 3100;
const baseURL = `http://127.0.0.1:${PORT}`;

/**
 * Runs against the production build (`pnpm build` first) in fixture mode: an
 * in-memory database that starts empty for every run and a scripted model, so
 * the smoke test needs no secrets and never touches real data.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      // CI uses Playwright's bundled Chromium. Locally, PLAYWRIGHT_CHANNEL=chrome
      // (or msedge) reuses an installed browser instead of downloading one.
      use: { ...devices['Desktop Chrome'], channel: process.env.PLAYWRIGHT_CHANNEL || undefined },
    },
  ],
  webServer: {
    command: `node node_modules/next/dist/bin/next start --port ${PORT}`,
    // A static file, so the readiness probe does not create chats.
    url: `${baseURL}${SAMPLE_DOCUMENT.url}`,
    env: { KLEO_FIXTURE_MODE: '1', NEXT_TELEMETRY_DISABLED: '1' },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
