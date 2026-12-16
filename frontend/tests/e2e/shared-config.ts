import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';

type E2eOptions = Pick<PlaywrightTestConfig, 'webServer' | 'testIgnore'> & {
  // Each config writes to its own folder: Playwright empties it when a run starts.
  name: 'dev' | 'prod' | 'remote';
  baseURL: string;
};

// Empty database variables force the in-memory PGlite: tests never reach a real database.
export const TEST_BACKEND_ENV = {
  APP_ENV: 'dev',
  DATABASE_URL: '',
  PROD_DATABASE_HOST: '',
  READY_SECRET: '',
  VERCEL: '',
};

// One worker (the tests share a backend) and no retries (flaky tests must be fixed, not hidden).
// Relative paths resolve from the config file, which lives in frontend/.
export function e2eConfig({ name, baseURL, ...rest }: E2eOptions) {
  return defineConfig({
    testDir: './tests/e2e',
    outputDir: `./test-results-${name}`,
    workers: 1,
    fullyParallel: false,
    retries: 0,
    forbidOnly: Boolean(process.env.CI),
    reporter: process.env.CI ? [['list'], ['github']] : 'list',
    use: { baseURL, trace: 'retain-on-failure' },
    projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
    ...rest,
  });
}
