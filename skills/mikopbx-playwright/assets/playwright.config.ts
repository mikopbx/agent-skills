import { defineConfig, devices } from '@playwright/test';

// Isolated Playwright workspace for the agent's playwright-test MCP server.
// It does not touch the repository's own browser tests (Core: tests/AdminCabinet, PHPUnit + Selenium).
//
// MIKOPBX_BASE_URL   admin interface URL, e.g. https://127.0.0.1:8443 or http://<container-ip>
// MIKOPBX_LOGIN      admin login    (only needed when the request does not come from 127.0.0.1)
// MIKOPBX_PASSWORD   admin password (never commit it, pass it from the environment)
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  forbidOnly: false,
  retries: 0,
  workers: 1,
  reporter: 'line',
  use: {
    baseURL: process.env.MIKOPBX_BASE_URL ?? 'http://127.0.0.1',
    ignoreHTTPSErrors: true, // MikoPBX ships a self-signed certificate
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
