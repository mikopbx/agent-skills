import { test, expect } from '@playwright/test';

// Seed test for the playwright-test MCP server. The MCP planner/generator runs it to get a live
// page and then drives the browser from there. It must hand over an AUTHENTICATED page and fail
// loudly otherwise, so that a broken login is never mistaken for a working session.
//
// MIKOPBX_LOGIN / MIKOPBX_PASSWORD come from the environment; never write them into this file.

// A protected page: unauthenticated visitors are redirected to /admin-cabinet/session/index.
const PROTECTED_PAGE = '/admin-cabinet/extensions/index';
// Rendered only by the main admin layout (src/AdminCabinet/Views/partials/topMenu.volt),
// never on the login page.
const AUTHENTICATED_MARKER = '#top-menu-search';

test('seed', async ({ page }) => {
  await page.goto(PROTECTED_PAGE);

  const loginForm = page.locator('#login-form');
  const marker = page.locator(AUTHENTICATED_MARKER);
  // Either the admin layout (localhost bypass or an existing session) or the login form.
  await expect(marker.or(loginForm).first()).toBeVisible({ timeout: 20_000 });

  if (await loginForm.isVisible()) {
    const login = process.env.MIKOPBX_LOGIN;
    const password = process.env.MIKOPBX_PASSWORD;
    if (!login || !password) {
      throw new Error(
        'MikoPBX shows the login form (the browser is not on 127.0.0.1). ' +
          'Set MIKOPBX_LOGIN and MIKOPBX_PASSWORD in the environment of the MCP server.',
      );
    }
    await page.fill('#login', login);
    await page.fill('#password', password);
    await page.click('#submitbutton');

    // Wait for the admin layout; a wrong password keeps the login form and fails here.
    await expect(marker, 'login failed: the admin interface did not open').toBeVisible({ timeout: 20_000 });
  }

  await expect(page).not.toHaveURL(/\/admin-cabinet\/session\//);
  await expect(marker).toBeVisible();
});
