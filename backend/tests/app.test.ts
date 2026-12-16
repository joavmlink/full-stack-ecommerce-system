import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import express from 'express';
import { createApp } from '../src/app.js';
import { createPool } from '../src/db/pool.js';
import { errorHandler } from '../src/middlewares/errorHandler.js';
import { requestId } from '../src/middlewares/requestId.js';
import { silentLogger } from '../src/logger.js';
import {
  createCaptureLogger,
  startDeadDatabase,
  startTestApp,
  startTestDatabase,
  testConfig,
  type TestApp,
  type TestDatabase,
} from './helpers.js';

// Generated per run: the repo holds no secret-looking literal, and any valid secret must work.
const READY_SECRET = randomBytes(32).toString('hex');
const ALLOWED_ORIGIN = 'http://127.0.0.1:5173';

type ErrorBody = { error: { code: string; message: string; details: unknown[]; requestId: string } };

let db: TestDatabase;
let server: TestApp;
let logger: ReturnType<typeof createCaptureLogger>;

before(async () => {
  db = await startTestDatabase();
  logger = createCaptureLogger();
  const config = testConfig({ readySecret: READY_SECRET, corsOrigins: [ALLOWED_ORIGIN] });
  server = await startTestApp(createApp({ config, pool: db.pool, logger }));
});

after(async () => {
  await server.close();
  await db.close();
});

beforeEach(async () => {
  await db.truncate();
  logger.raw.length = 0;
});

async function errorBody(response: Response): Promise<ErrorBody['error']> {
  return ((await response.json()) as ErrorBody).error;
}

function postJson(path: string, body: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${server.url}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body,
  });
}

describe('health and readiness', () => {
  test('GET /api/health answers ok, uncached, with a request id', async () => {
    const response = await fetch(`${server.url}/api/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(response.headers.get('x-request-id') ?? '', /^[0-9a-f-]{36}$/);
  });

  test('HEAD /api/health answers 200', async () => {
    assert.equal((await fetch(`${server.url}/api/health`, { method: 'HEAD' })).status, 200);
  });

  test('an unsupported method answers 405 with Allow', async () => {
    const response = await fetch(`${server.url}/api/health`, { method: 'DELETE' });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET, HEAD');
    assert.equal((await errorBody(response)).code, 'METHOD_NOT_ALLOWED');
  });

  test('GET /api/ready hides itself without the right secret', async () => {
    for (const headers of [{}, { 'X-Ready-Secret': 'wrong' }, { 'X-Ready-Secret': `${READY_SECRET}x` }]) {
      const response = await fetch(`${server.url}/api/ready`, { headers });
      assert.equal(response.status, 404);
      assert.equal((await errorBody(response)).code, 'ROUTE_NOT_FOUND');
    }
  });

  test('GET /api/ready checks the database with the right secret', async () => {
    const response = await fetch(`${server.url}/api/ready`, { headers: { 'X-Ready-Secret': READY_SECRET } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ready' });
  });

  test('GET /api/ready answers 404 when no secret is configured', async () => {
    const app = await startTestApp(createApp({ config: testConfig(), pool: db.pool, logger: silentLogger }));
    try {
      const response = await fetch(`${app.url}/api/ready`, { headers: { 'X-Ready-Secret': READY_SECRET } });
      assert.equal(response.status, 404);
    } finally {
      await app.close();
    }
  });

  test('with the database down, ready answers 503 and health still answers 200', async () => {
    const dead = await startDeadDatabase();
    const pool = createPool(dead.connectionString, silentLogger, { max: 1 });
    const config = testConfig({ readySecret: READY_SECRET });
    const app = await startTestApp(createApp({ config, pool, logger: silentLogger }));
    try {
      const ready = await fetch(`${app.url}/api/ready`, { headers: { 'X-Ready-Secret': READY_SECRET } });
      assert.equal(ready.status, 503);
      assert.equal(ready.headers.get('retry-after'), '5');
      assert.equal((await errorBody(ready)).code, 'SERVICE_UNAVAILABLE');
      assert.equal((await fetch(`${app.url}/api/health`)).status, 200);
    } finally {
      await app.close();
      await pool.end();
      await dead.close();
    }
  });
});

describe('error format', () => {
  test('an unknown route answers the single JSON error format', async () => {
    const response = await fetch(`${server.url}/api/does-not-exist`);
    const error = await errorBody(response);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(error, {
      code: 'ROUTE_NOT_FOUND',
      message: 'The route does not exist',
      details: [],
      requestId: response.headers.get('x-request-id'),
    });
  });

  test('invalid JSON answers 400 INVALID_JSON', async () => {
    const response = await postJson('/api/anything', '{"broken": ');
    assert.equal(response.status, 400);
    assert.equal((await errorBody(response)).code, 'INVALID_JSON');
  });

  test('a body over 10 KB answers 413', async () => {
    const response = await postJson('/api/anything', JSON.stringify({ text: 'x'.repeat(11 * 1024) }));
    assert.equal(response.status, 413);
    assert.equal((await errorBody(response)).code, 'PAYLOAD_TOO_LARGE');
  });

  test('a body that is not JSON, a wrong charset or a compressed body answers 415', async () => {
    const cases: Record<string, string>[] = [
      { 'Content-Type': 'text/plain' },
      { 'Content-Type': 'application/json; charset=latin1' },
      { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
    ];
    for (const headers of cases) {
      const response = await postJson('/api/anything', '{}', headers);
      assert.equal(response.status, 415, JSON.stringify(headers));
      assert.equal((await errorBody(response)).code, 'UNSUPPORTED_MEDIA_TYPE');
    }
  });

  test('valid JSON on an unknown route answers 404', async () => {
    assert.equal((await postJson('/api/anything', '{"ok":true}')).status, 404);
  });
});

describe('unexpected errors', () => {
  test('a 500 hides the details from the client and logs the stack with the request id', async () => {
    const capture = createCaptureLogger();
    const app = express();
    app.use(requestId);
    app.get('/boom', () => {
      throw new Error('internal detail that must stay private');
    });
    app.use(errorHandler(capture));
    const running = await startTestApp(app);
    try {
      const response = await fetch(`${running.url}/boom?token=abc`);
      const text = await response.text();
      assert.equal(response.status, 500);
      assert.ok(!text.includes('internal detail'));
      const error = (JSON.parse(text) as ErrorBody).error;
      assert.equal(error.code, 'INTERNAL_ERROR');

      const [line] = capture.lines.filter((entry) => entry.event === 'request_failed');
      assert.equal(line?.requestId, error.requestId);
      assert.equal(line?.path, '/boom');
      assert.match(JSON.stringify(line?.error), /internal detail that must stay private/);
      assert.match(JSON.stringify(line?.error), /stack/);
    } finally {
      await running.close();
    }
  });
});

describe('security headers', () => {
  test('sends Helmet headers and hides the framework', async () => {
    const response = await fetch(`${server.url}/api/health`);
    assert.equal(response.headers.get('x-powered-by'), null);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(response.headers.get('content-security-policy'));
  });
});

describe('CORS', () => {
  test('an allowed origin gets credentials and the exposed headers', async () => {
    const response = await fetch(`${server.url}/api/health`, { headers: { Origin: ALLOWED_ORIGIN } });
    assert.equal(response.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
    const exposed = response.headers.get('access-control-expose-headers') ?? '';
    for (const header of ['Link', 'X-Request-Id', 'RateLimit', 'Retry-After'])
      assert.ok(exposed.includes(header), header);
  });

  test('another origin gets no CORS headers and is not rejected', async () => {
    const response = await fetch(`${server.url}/api/health`, { headers: { Origin: 'https://evil.example' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  });

  test('answers the preflight for an allowed origin', async () => {
    const response = await fetch(`${server.url}/api/anything`, {
      method: 'OPTIONS',
      headers: {
        Origin: ALLOWED_ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);
    assert.match(response.headers.get('access-control-allow-methods') ?? '', /POST/);
    assert.match(response.headers.get('access-control-allow-headers') ?? '', /Content-Type/);
  });
});

describe('request log', () => {
  test('logs one line per request without the query string or the client address', async () => {
    const response = await fetch(`${server.url}/api/health?email=someone-at-example`);
    // The line is written when the response finishes; reading the body guarantees that.
    await response.text();
    const [line] = logger.lines.filter((entry) => entry.event === 'request');
    assert.equal(line?.module, 'http');
    assert.equal(line?.method, 'GET');
    assert.equal(line?.path, '/api/health');
    assert.equal(line?.status, 200);
    assert.equal(typeof line?.durationMs, 'number');
    assert.equal(line?.requestId, response.headers.get('x-request-id'));
    const everything = logger.raw.join('\n');
    assert.ok(!everything.includes('someone-at-example'));
    assert.ok(!everything.includes('127.0.0.1'));
  });
});
