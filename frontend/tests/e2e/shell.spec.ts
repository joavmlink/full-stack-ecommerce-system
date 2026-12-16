import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const BANNER_TEXT = 'Demo / portfolio project · no real purchases · do not enter real data';

// The paths of the scripts the page downloads, to check each page loads only its chunk.
function recordScripts(page: Page): string[] {
  const paths: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script') paths.push(new URL(request.url()).pathname);
  });
  return paths;
}

const downloaded = (paths: string[], page: string) => paths.some((path) => path.includes(page));

test('the home page shows the demo banner and downloads only its own chunk', async ({ page }) => {
  const scripts = recordScripts(page);
  await page.goto('/');
  await expect(page.getByTestId('home-page')).toBeVisible();
  await expect(page.getByTestId('demo-banner')).toHaveText(BANNER_TEXT);
  await expect(page).toHaveTitle('Storefront (demo)');
  expect(downloaded(scripts, 'HomePage')).toBe(true);
  expect(downloaded(scripts, 'NotFoundPage')).toBe(false);
});

test('an unknown address shows the 404 page, and its link loads the home chunk on demand', async ({ page }) => {
  const scripts = recordScripts(page);
  await page.goto('/this-page-does-not-exist');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  expect(downloaded(scripts, 'NotFoundPage')).toBe(true);
  expect(downloaded(scripts, 'HomePage')).toBe(false);

  await page.getByTestId('not-found-page').getByRole('link', { name: 'Go to the home page' }).click();
  await expect(page.getByTestId('home-page')).toBeVisible();
  await expect(page).toHaveURL('/');
  expect(downloaded(scripts, 'HomePage')).toBe(true);
});

test('keyboard users can skip straight to the content', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('home-page')).toBeVisible();
  await page.keyboard.press('Tab');
  const skipLink = page.getByRole('link', { name: 'Skip to content' });
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
});

test('the API answers on the same origin with its error format', async ({ request }) => {
  const health = await request.get('/api/health');
  expect(health.status()).toBe(200);
  expect(await health.json()).toEqual({ status: 'ok' });

  const missing = await request.get('/api/this-route-does-not-exist');
  expect(missing.status()).toBe(404);
  const body = (await missing.json()) as { error: { code: string; requestId: string } };
  expect(body.error.code).toBe('ROUTE_NOT_FOUND');
  expect(body.error.requestId).toBeTruthy();
  expect(missing.headers()['x-request-id']).toBe(body.error.requestId);
});
