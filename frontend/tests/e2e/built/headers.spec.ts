import { expect, test } from '../fixtures';

// Runs against the production build and the deployed site, which serve vercel.json's headers.
test('pages and assets carry the security and cache headers from vercel.json', async ({ page, request }) => {
  const response = await page.goto('/');
  const headers = response?.headers() ?? {};
  expect(headers['content-security-policy']).toContain("script-src 'self'");
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['x-content-type-options']).toBe('nosniff');
  // The page renders under the CSP; the watchdog fails the test on any violation.
  await expect(page.getByTestId('home-page')).toBeVisible();

  const entryScript = await page.locator('script[src^="/assets/"]').first().getAttribute('src');
  expect(entryScript).toBeTruthy();
  const asset = await request.get(entryScript ?? '');
  expect(asset.status()).toBe(200);
  expect(asset.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
});

test('a missing chunk is a 404, never the app page', async ({ request }) => {
  const response = await request.get('/assets/DoesNotExist-00000000.js');
  expect(response.status()).toBe(404);
  expect(await response.text()).not.toContain('<div id="root">');
});
