// Loads the serverless entry point with different environments and checks how it answers.
import assert from 'node:assert/strict';
import { createServer as createTcpServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, test } from 'node:test';
import type { Express } from 'express';
import { startTestApp, startTestDatabase, type TestApp } from './helpers.js';

const ENV_NAMES = ['APP_ENV', 'DATABASE_URL', 'PROD_DATABASE_HOST', 'CORS_ORIGINS', 'READY_SECRET', 'VERCEL'];
const original = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]));
const opened: { close: () => Promise<void> }[] = [];
let loads = 0;

afterEach(async () => {
  while (opened.length > 0) await opened.pop()?.close();
  for (const name of ENV_NAMES) {
    if (original[name] === undefined) delete process.env[name];
    else process.env[name] = original[name];
  }
});

// Imports a fresh copy of the entry point after setting the environment it reads at load time.
async function loadEntry(env: Record<string, string>): Promise<TestApp> {
  for (const name of ENV_NAMES) delete process.env[name];
  Object.assign(process.env, env);
  loads += 1;
  const module = (await import(`../src/vercel.js?case=${loads}`)) as { default: Express };
  const app = await startTestApp(module.default);
  opened.push(app);
  return app;
}

// A TCP server that counts connections and drops them, standing in for a database.
async function startCountingDatabase(): Promise<{ connectionString: string; connections: () => number }> {
  let connections = 0;
  const server = createTcpServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  opened.push({ close: () => new Promise<void>((resolve) => server.close(() => resolve())) });
  const { port } = server.address() as AddressInfo;
  return {
    connectionString: `postgresql://app_user:not-a-real-password@127.0.0.1:${port}/app`,
    connections: () => connections,
  };
}

type ErrorBody = { error: { code: string; requestId: string } };

describe('serverless entry point', () => {
  test('without configuration it answers 503 SERVER_MISCONFIGURED and health stays up', async () => {
    const app = await loadEntry({});
    const response = await fetch(`${app.url}/api/anything`);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('retry-after'), '60');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = (await response.json()) as ErrorBody;
    assert.equal(body.error.code, 'SERVER_MISCONFIGURED');
    assert.equal(body.error.requestId, response.headers.get('x-request-id'));
    assert.equal((await fetch(`${app.url}/api/health`)).status, 200);
  });

  test('forces VERCEL=1 itself', async () => {
    await loadEntry({});
    assert.equal(process.env.VERCEL, '1');
  });

  test('answers the health check without opening a database connection', async () => {
    const database = await startCountingDatabase();
    const app = await loadEntry({ APP_ENV: 'dev', DATABASE_URL: database.connectionString });
    const response = await fetch(`${app.url}/api/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
    assert.equal(database.connections(), 0);
  });

  test('a request that needs the database answers 503 when it is unreachable', async () => {
    const database = await startCountingDatabase();
    const app = await loadEntry({ APP_ENV: 'dev', DATABASE_URL: database.connectionString });
    const response = await fetch(`${app.url}/api/anything`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 503);
    assert.equal(((await response.json()) as ErrorBody).error.code, 'SERVICE_UNAVAILABLE');
    assert.ok(database.connections() > 0);
  });

  test('applies the JSON body rules of the app', async () => {
    // Writes go through the rate limiter in Postgres before the JSON parser, so this
    // test needs a working database.
    const database = await startTestDatabase();
    opened.push(database);
    const app = await loadEntry({ APP_ENV: 'dev', DATABASE_URL: database.connectionString });
    const send = (body: string) =>
      fetch(`${app.url}/api/anything`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });

    const invalid = await send('{"broken": ');
    assert.equal(invalid.status, 400);
    assert.equal(((await invalid.json()) as ErrorBody).error.code, 'INVALID_JSON');

    const tooLarge = await send(JSON.stringify({ text: 'x'.repeat(11 * 1024) }));
    assert.equal(tooLarge.status, 413);
    assert.equal(((await tooLarge.json()) as ErrorBody).error.code, 'PAYLOAD_TOO_LARGE');
  });
});
