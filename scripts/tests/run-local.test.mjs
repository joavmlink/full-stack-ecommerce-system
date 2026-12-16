import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildLocalEnv } from '../run-local.mjs';

describe('buildLocalEnv', () => {
  test('copies prefixed variables to their standard names', () => {
    const env = buildLocalEnv({ ECOM_DATABASE_URL: 'value-a', PATH: 'p' });
    assert.equal(env.DATABASE_URL, 'value-a');
    assert.equal(env.ECOM_DATABASE_URL, 'value-a');
    assert.equal(env.PATH, 'p');
  });

  test('an explicit standard variable wins over the prefixed one', () => {
    assert.equal(buildLocalEnv({ ECOM_PORT: '4000', PORT: '5000' }).PORT, '5000');
  });

  test('APP_ENV defaults to dev, and both the standard and the prefixed name override it', () => {
    assert.equal(buildLocalEnv({}).APP_ENV, 'dev');
    assert.equal(buildLocalEnv({ APP_ENV: 'qa' }).APP_ENV, 'qa');
    assert.equal(buildLocalEnv({ ECOM_APP_ENV: 'qa' }).APP_ENV, 'qa');
  });

  test('ignores the bare prefix and other projects', () => {
    const env = buildLocalEnv({ ECOM_: 'x', OTHER_DATABASE_URL: 'y' });
    assert.equal(env[''], undefined);
    assert.equal(env.DATABASE_URL, undefined);
  });
});
