import assert from 'node:assert/strict';
import { request } from 'node:http';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, test } from 'node:test';
import express from 'express';
import { startServer } from '../src/server.js';

function appWithHealth() {
  const app = express();
  app.get('/ping', (_req, res) => {
    res.json({ ok: true });
  });
  return app;
}

describe('startServer', () => {
  test('close is idempotent and runs onClose once', async () => {
    let closed = 0;
    const server = await startServer(appWithHealth(), {
      port: 0,
      onClose: () => {
        closed += 1;
        return Promise.resolve();
      },
    });
    assert.ok(server.port > 0);
    await Promise.all([server.close(), server.close()]);
    await server.close();
    assert.equal(closed, 1);
  });

  test('an idle keep-alive connection does not hold up the shutdown', async () => {
    const server = await startServer(appWithHealth(), { port: 0 });
    await new Promise<void>((resolve, reject) => {
      const req = request(
        { port: server.port, host: '127.0.0.1', path: '/ping', headers: { Connection: 'keep-alive' } },
        (res) => {
          res.resume();
          res.on('end', resolve);
        },
      );
      req.on('error', reject);
      req.end();
    });
    const outcome = await Promise.race([server.close().then(() => 'closed'), sleep(1_000).then(() => 'waited')]);
    if (outcome !== 'closed') assert.fail('close waited for the idle keep-alive connection');
  });

  test('a busy port fails with EADDRINUSE', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const { port } = blocker.address() as AddressInfo;
    try {
      await assert.rejects(startServer(appWithHealth(), { port }), { code: 'EADDRINUSE' });
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });
});
