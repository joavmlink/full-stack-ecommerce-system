import type { Page } from '@playwright/test';
import { anyOf, expect, test } from '../fixtures';

// Production build only: the 404 page's chunk is answered with a 404 on purpose.
const NOT_FOUND_CHUNK = /\/assets\/NotFoundPage-[^/]+\.js$/;

test.use({
  allowedProblems: anyOf(
    /NotFoundPage-[^/\s]+\.js/,
    /Failed to fetch dynamically imported module/,
    /Failed to load resource: the server responded with a status of 404/,
    /net::ERR_ABORTED/,
  ),
});

function countLoads(page: Page): () => number {
  let loads = 0;
  page.on('load', () => {
    loads += 1;
  });
  return () => loads;
}

test('a chunk that fails once reloads the page once and then shows it', async ({ page }) => {
  let chunkRequests = 0;
  await page.route(NOT_FOUND_CHUNK, (route) => {
    chunkRequests += 1;
    return chunkRequests === 1 ? route.fulfill({ status: 404, body: 'Not Found' }) : route.continue();
  });
  const loads = countLoads(page);

  await page.goto('/this-page-does-not-exist');

  await expect(page.getByTestId('not-found-page')).toBeVisible();
  expect(loads()).toBe(2);
  // The failed import, the refetch with cache "reload", and the import after reloading.
  expect(chunkRequests).toBeGreaterThanOrEqual(3);
});

test('a chunk that always fails shows the Error Boundary without a reload loop', async ({ page }) => {
  await page.route(NOT_FOUND_CHUNK, (route) => route.fulfill({ status: 404, body: 'Not Found' }));
  const loads = countLoads(page);

  await page.goto('/this-page-does-not-exist');

  await expect.poll(loads).toBe(2);
  const boundary = page.getByTestId('error-boundary');
  await expect(boundary).toBeVisible();
  // Proving that no loop happens needs a time window: no further load may occur.
  await page.waitForTimeout(2_000);
  expect(loads()).toBe(2);

  // "Try again" reloads once on request, and the guard still prevents a loop.
  await boundary.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(loads).toBe(3);
  await expect(boundary).toBeVisible();
  await page.waitForTimeout(2_000);
  expect(loads()).toBe(3);
});
