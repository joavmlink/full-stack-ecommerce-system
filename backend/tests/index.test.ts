// Runs src/index.ts as a real child process, the way `npm run dev` starts it.
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { after, describe, test } from 'node:test';

const BACKEND = fileURLToPath(new URL('..', import.meta.url));
const NO_POSIX_SIGNALS = process.platform === 'win32' ? 'Windows has no POSIX signals (runs in CI on Linux)' : false;
const children: ChildProcess[] = [];

type Started = { child: ChildProcess; lines: Record<string, unknown>[]; exited: Promise<number | null> };

function startProcess(env: Record<string, string>): Started {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: BACKEND,
    env: { ...process.env, APP_ENV: 'dev', PORT: '0', DATABASE_URL: '', VERCEL: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  const lines: Record<string, unknown>[] = [];
  let buffer = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    buffer += chunk.toString();
    const parts = buffer.split('\n');
    buffer = parts.pop() ?? '';
    for (const part of parts) if (part.trim()) lines.push(JSON.parse(part) as Record<string, unknown>);
  });
  child.stderr?.resume();
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  return { child, lines, exited };
}

async function waitForEvent(started: Started, event: string, timeoutMs = 20_000): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const line = started.lines.find((entry) => entry.event === event);
    if (line) return line;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`the process never logged ${event}`);
}

after(() => {
  for (const child of children) if (child.exitCode === null) child.kill();
});

describe('server process', () => {
  test('starts, logs its port and answers the health check', async () => {
    const started = startProcess({});
    const listening = await waitForEvent(started, 'server_listening');
    assert.ok(started.lines.some((line) => line.event === 'server_starting'));
    const response = await fetch(`http://127.0.0.1:${String(listening.port)}/api/health`);
    assert.equal(response.status, 200);
    started.child.kill();
    await started.exited;
  });

  test('an invalid configuration exits with code 1 and names the variable', async () => {
    const started = startProcess({ APP_ENV: '' });
    assert.equal(await started.exited, 1);
    const failure = started.lines.find((line) => line.event === 'server_start_failed');
    assert.match(JSON.stringify(failure), /APP_ENV/);
  });

  test('a busy port exits with code 1', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const { port } = blocker.address() as AddressInfo;
    try {
      const started = startProcess({ PORT: String(port) });
      assert.equal(await started.exited, 1);
      assert.match(JSON.stringify(started.lines.find((line) => line.event === 'server_start_failed')), /EADDRINUSE/);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  test('SIGTERM closes the server and exits with code 0', { skip: NO_POSIX_SIGNALS }, async () => {
    const started = startProcess({});
    await waitForEvent(started, 'server_listening');
    started.child.kill('SIGTERM');
    assert.equal(await started.exited, 0);
    assert.ok(started.lines.some((line) => line.event === 'server_stopped'));
  });

  test('a signal during startup closes what was opened and exits with code 1', { skip: NO_POSIX_SIGNALS }, async () => {
    const started = startProcess({});
    await waitForEvent(started, 'server_starting');
    started.child.kill('SIGTERM');
    assert.equal(await started.exited, 1);
    assert.ok(!started.lines.some((line) => line.event === 'server_listening'));
  });
});
