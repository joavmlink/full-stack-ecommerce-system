import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, before, beforeEach, describe, test } from 'node:test';
import { createApp, type RateLimits } from '../../src/app.js';
import type { Config } from '../../src/config.js';
import { createPool, type Pool } from '../../src/db/pool.js';
import { silentLogger } from '../../src/logger.js';
import { PostgresStore } from '../../src/middlewares/rateLimit.js';
import {
  createCaptureLogger,
  startDeadDatabase,
  startTestApp,
  startTestDatabase,
  testConfig,
  type TestApp,
  type TestDatabase,
} from '../helpers.js';

let db: TestDatabase;
const opened: TestApp[] = [];

before(async () => {
  db = await startTestDatabase();
});

after(async () => {
  await Promise.all(opened.map((app) => app.close()));
  await db.close();
});

beforeEach(async () => {
  await db.truncate();
});

function limits(reads: number, writes: number, windowMs = 60_000): RateLimits {
  return { reads: { limit: reads, windowMs }, writes: { limit: writes, windowMs }, cleanupProbability: 0 };
}

async function startApp(rateLimits: RateLimits, options: { pool?: Pool; config?: Config } = {}): Promise<TestApp> {
  const app = await startTestApp(
    createApp({
      config: options.config ?? testConfig(),
      pool: options.pool ?? db.pool,
      logger: silentLogger,
      rateLimits,
    }),
  );
  opened.push(app);
  return app;
}

async function post(app: TestApp): Promise<Response> {
  const response = await fetch(`${app.url}/api/anything`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  await response.arrayBuffer();
  return response;
}

async function get(app: TestApp, headers: Record<string, string> = {}): Promise<Response> {
  const response = await fetch(`${app.url}/api/anything`, { headers });
  await response.arrayBuffer();
  return response;
}

describe('write limits', () => {
  test('are shared between instances and answer 429 with the standard headers', async () => {
    const first = await startApp(limits(100, 3));
    const second = await startApp(limits(100, 3));
    assert.deepEqual(
      [(await post(first)).status, (await post(second)).status, (await post(first)).status],
      [404, 404, 404],
    );
    const limited = await fetch(`${second.url}/api/anything`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(limited.status, 429);
    assert.equal(((await limited.json()) as { error: { code: string } }).error.code, 'RATE_LIMITED');
    assert.ok(limited.headers.get('ratelimit-policy'));
    assert.ok(limited.headers.get('ratelimit'));
  });

  test('store a hash of the client address, never the address itself', async () => {
    await post(await startApp(limits(100, 5)));
    const { rows } = await db.pool.query<{ key: string }>('SELECT key FROM rate_limits');
    assert.equal(rows.length, 1);
    assert.match(rows[0]?.key ?? '', /^writes:[0-9a-f]{64}$/);
    assert.ok(!rows[0]?.key.includes('127.0.0.1'));
  });

  test('start counting again when the window ends', async () => {
    const app = await startApp(limits(100, 1, 300));
    assert.equal((await post(app)).status, 404);
    assert.equal((await post(app)).status, 429);
    await sleep(400);
    assert.equal((await post(app)).status, 404);
  });
});

describe('read limits', () => {
  test('are counted in memory without touching the database', async () => {
    const dead = await startDeadDatabase();
    const pool = createPool(dead.connectionString, silentLogger, { max: 1 });
    try {
      const app = await startApp(limits(2, 100), { pool });
      assert.deepEqual([(await get(app)).status, (await get(app)).status, (await get(app)).status], [404, 404, 429]);
    } finally {
      await pool.end();
      await dead.close();
    }
  });

  test('start counting again when the window ends', async () => {
    const app = await startApp(limits(1, 100, 300));
    assert.equal((await get(app)).status, 404);
    assert.equal((await get(app)).status, 429);
    await sleep(400);
    assert.equal((await get(app)).status, 404);
  });

  test('never apply to the health check', async () => {
    const app = await startApp(limits(1, 1));
    for (let attempt = 0; attempt < 3; attempt++) {
      assert.equal((await fetch(`${app.url}/api/health`)).status, 200);
    }
  });
});

describe('client address behind the proxy', () => {
  test('with trust proxy, each X-Forwarded-For address has its own counter', async () => {
    const app = await startApp(limits(1, 100), { config: testConfig({ onVercel: true }) });
    assert.equal((await get(app, { 'X-Forwarded-For': '203.0.113.1' })).status, 404);
    assert.equal((await get(app, { 'X-Forwarded-For': '203.0.113.1' })).status, 429);
    assert.equal((await get(app, { 'X-Forwarded-For': '203.0.113.2' })).status, 404);
  });

  test('without trust proxy, a forged X-Forwarded-For cannot dodge the limit', async () => {
    const app = await startApp(limits(1, 100));
    assert.equal((await get(app, { 'X-Forwarded-For': '203.0.113.1' })).status, 404);
    assert.equal((await get(app, { 'X-Forwarded-For': '203.0.113.2' })).status, 429);
  });
});

describe('PostgresStore', () => {
  function storeOptions(windowMs: number) {
    return { windowMs } as Parameters<PostgresStore['init']>[0];
  }

  test('cleans expired rows in the background', async () => {
    await db.pool.query(
      "INSERT INTO rate_limits (key, hits, reset_at) VALUES ('writes:old', 3, now() - interval '1 hour')",
    );
    const store = new PostgresStore(db.pool, silentLogger, { prefix: 'writes', cleanupProbability: 1 });
    store.init(storeOptions(60_000));
    await store.increment('client');
    await sleep(50);
    const { rows } = await db.pool.query<{ key: string }>('SELECT key FROM rate_limits ORDER BY key');
    assert.deepEqual(
      rows.map((row) => row.key),
      ['writes:client'],
    );
  });

  test('a failed cleanup is logged and the request does not wait for it', async () => {
    const logger = createCaptureLogger();
    const upsert = { rows: [{ hits: 1, reset_at: new Date() }] };
    const fakePool = {
      query: (sql: string) => {
        if (sql.startsWith('DELETE')) {
          return new Promise((_resolve, reject) => setTimeout(() => reject(new Error('cleanup failed')), 100));
        }
        return Promise.resolve(upsert);
      },
    } as unknown as Pool;
    const store = new PostgresStore(fakePool, logger, { prefix: 'writes', cleanupProbability: 1 });
    store.init(storeOptions(60_000));

    const outcome = await Promise.race([
      store.increment('client').then(() => 'finished'),
      sleep(1_000).then(() => 'waited'),
    ]);
    if (outcome !== 'finished') assert.fail('increment waited for the cleanup');

    await sleep(200);
    assert.deepEqual(
      logger.lines.map((line) => line.event),
      ['rate_limit_cleanup_failed'],
    );
  });

  test('decrement and resetKey adjust one client only', async () => {
    const store = new PostgresStore(db.pool, silentLogger, { prefix: 'writes', cleanupProbability: 0 });
    store.init(storeOptions(60_000));
    await store.increment('a');
    await store.increment('a');
    await store.increment('b');
    await store.decrement('a');
    assert.equal((await store.increment('a')).totalHits, 2);
    await store.resetKey('a');
    assert.equal((await store.increment('a')).totalHits, 1);
    assert.equal((await store.increment('b')).totalHits, 2);
  });
});
