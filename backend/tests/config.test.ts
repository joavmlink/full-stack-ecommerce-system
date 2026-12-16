import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, test } from 'node:test';
import { ConfigError, findEnvironmentMismatch, loadConfig, normalizeOrigin } from '../src/config.js';

const DEV_URL = 'postgresql://app_user:not-a-real-password@dev-db.example.test/app';
const PROD_URL = 'postgresql://app_user:not-a-real-password@prod-db.example.test/app';

function problemsOf(env: NodeJS.ProcessEnv): string[] {
  try {
    loadConfig(env);
  } catch (error) {
    assert.ok(error instanceof ConfigError);
    return error.problems;
  }
  assert.fail('expected the configuration to be rejected');
}

describe('loadConfig', () => {
  test('starts with safe defaults from the minimum configuration', () => {
    assert.deepEqual(loadConfig({ APP_ENV: 'dev' }), {
      appEnv: 'dev',
      port: 3000,
      databaseUrl: undefined,
      corsOrigins: [],
      readySecret: undefined,
      onVercel: false,
    });
  });

  test('treats empty values as missing, including numbers', () => {
    const config = loadConfig({ APP_ENV: 'dev', PORT: '', DATABASE_URL: ' ', CORS_ORIGINS: '', READY_SECRET: '' });
    assert.equal(config.port, 3000);
    assert.equal(config.databaseUrl, undefined);
    assert.deepEqual(config.corsOrigins, []);
    assert.equal(config.readySecret, undefined);
  });

  test('accepts port 0 so the system can pick a free port', () => {
    assert.equal(loadConfig({ APP_ENV: 'dev', PORT: '0' }).port, 0);
  });

  test('rejects a missing or unknown APP_ENV', () => {
    assert.match(problemsOf({}).join(), /^APP_ENV:/);
    assert.match(problemsOf({ APP_ENV: 'production' }).join(), /^APP_ENV: expected one of dev, qa, prod/);
  });

  test('rejects invalid values with the variable name', () => {
    assert.match(problemsOf({ APP_ENV: 'dev', PORT: 'abc' }).join(), /^PORT:/);
    assert.match(problemsOf({ APP_ENV: 'dev', PORT: '70000' }).join(), /^PORT:/);
    assert.match(problemsOf({ APP_ENV: 'dev', PORT: '3.5' }).join(), /^PORT:/);
    assert.match(
      problemsOf({ APP_ENV: 'dev', DATABASE_URL: 'mysql://h/db' }).join(),
      /^DATABASE_URL: expected a postgres/,
    );
    assert.match(problemsOf({ APP_ENV: 'dev', READY_SECRET: 'short' }).join(), /^READY_SECRET: expected at least 32/);
  });

  test('accepts both postgres URL schemes', () => {
    assert.equal(loadConfig({ APP_ENV: 'dev', DATABASE_URL: DEV_URL }).databaseUrl, DEV_URL);
    const legacy = DEV_URL.replace('postgresql://', 'postgres://');
    assert.equal(loadConfig({ APP_ENV: 'dev', DATABASE_URL: legacy }).databaseUrl, legacy);
  });

  test('requires DATABASE_URL on Vercel', () => {
    assert.deepEqual(problemsOf({ APP_ENV: 'dev', VERCEL: '1' }), ['DATABASE_URL: required outside local development']);
    assert.equal(loadConfig({ APP_ENV: 'dev', VERCEL: '1', DATABASE_URL: DEV_URL }).onVercel, true);
  });

  test('never includes a value in the error messages', () => {
    // Generated per run, so the repo holds no secret-looking literal. The prefix keeps it from
    // ever being a valid number.
    const secretLooking = `x-${randomBytes(8).toString('hex')}`;
    const problems = problemsOf({
      APP_ENV: secretLooking,
      PORT: secretLooking,
      DATABASE_URL: `https://user:${secretLooking}@host/db`,
      READY_SECRET: secretLooking,
      CORS_ORIGINS: `https://${secretLooking}.example/path`,
    });
    assert.equal(problems.length, 5);
    assert.ok(problems.every((problem) => !problem.includes(secretLooking)));
  });
});

describe('CORS origins', () => {
  test('normalizes each origin', () => {
    const config = loadConfig({ APP_ENV: 'dev', CORS_ORIGINS: 'https://SHOP.example:443, http://127.0.0.1:5173/' });
    assert.deepEqual(config.corsOrigins, ['https://shop.example', 'http://127.0.0.1:5173']);
  });

  test('rejects paths, queries, fragments, credentials and other schemes', () => {
    for (const origin of [
      'https://shop.example/admin',
      'https://shop.example?x=1',
      'https://shop.example#top',
      'https://user:pass@shop.example',
      'ftp://shop.example',
      'not a url',
    ]) {
      assert.throws(() => normalizeOrigin(origin), Error, origin);
      assert.match(problemsOf({ APP_ENV: 'dev', CORS_ORIGINS: origin }).join(), /^CORS_ORIGINS:/, origin);
    }
  });
});

describe('environment guard', () => {
  const prodHost = 'prod-db.example.test';

  test('a non-prod environment refuses the production database', () => {
    for (const appEnv of ['dev', 'qa'] as const) {
      assert.match(findEnvironmentMismatch(appEnv, PROD_URL, prodHost) ?? '', /is the production database/);
    }
    assert.match(
      problemsOf({ APP_ENV: 'qa', DATABASE_URL: PROD_URL, PROD_DATABASE_HOST: 'PROD-DB.example.test' }).join(),
      /is the production database/,
    );
  });

  test('prod requires the production database and its host', () => {
    assert.match(findEnvironmentMismatch('prod', PROD_URL, undefined) ?? '', /PROD_DATABASE_HOST: required/);
    assert.match(findEnvironmentMismatch('prod', DEV_URL, prodHost) ?? '', /is not the production database/);
    assert.match(findEnvironmentMismatch('prod', undefined, prodHost) ?? '', /is not the production database/);
    assert.equal(findEnvironmentMismatch('prod', PROD_URL, prodHost), undefined);
  });

  test('non-prod environments pass with their own database or without a production host', () => {
    assert.equal(findEnvironmentMismatch('dev', DEV_URL, prodHost), undefined);
    assert.equal(findEnvironmentMismatch('dev', DEV_URL, undefined), undefined);
    assert.equal(findEnvironmentMismatch('dev', undefined, prodHost), undefined);
  });
});
