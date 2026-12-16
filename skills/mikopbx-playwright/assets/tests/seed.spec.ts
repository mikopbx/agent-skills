import { test } from '@playwright/test';

// Seed test for the playwright-test MCP server. The MCP planner/generator runs it to get a live,
// already authenticated page and then drives the browser from there.
// It must stay a single test that passes; do not add assertions.
test('seed', async ({ page }) => {
  await page.goto('/admin-cabinet/session/index');

  // Requests from 127.0.0.1 skip authentication in MikoPBX, so the login form may not appear.
  // Through a Docker port mapping or from another host it does: log in from the environment.
  const login = process.env.MIKOPBX_LOGIN;
  const password = process.env.MIKOPBX_PASSWORD;
  const form = page.locator('#login-form');
  if (login && password && (await form.count()) > 0) {
    await page.fill('input[name="login"]', login);
    await page.fill('input[name="password"]', password);
    await page.click('#submitbutton');
    await page.waitForURL(url => !url.pathname.startsWith('/admin-cabinet/session'), { timeout: 15000 }).catch(() => {});
  }
});
