import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  failedChunkUrl,
  installPreloadRecovery,
  recoverFromChunkError,
  type RecoveryDependencies,
} from '../../src/app/preloadRecovery';
import type { KeyValueStorage } from '../../src/app/reloadGuard';

const ORIGIN = 'https://shop.example';
const CHUNK = `${ORIGIN}/assets/HomePage-abc123.js`;

function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) };
}

function fakeDependencies(overrides: Partial<RecoveryDependencies> = {}) {
  const calls: string[] = [];
  const deps: RecoveryDependencies = {
    origin: ORIGIN,
    storage: memoryStorage(),
    now: () => 1_800_000_000_000,
    refetch: (url) => {
      calls.push(`refetch ${url}`);
      return Promise.resolve();
    },
    reload: () => void calls.push('reload'),
    ...overrides,
  };
  return { deps, calls };
}

describe('failedChunkUrl', () => {
  test('reads the chunk from Chromium and Firefox messages', () => {
    assert.equal(failedChunkUrl(new TypeError(`Failed to fetch dynamically imported module: ${CHUNK}`), ORIGIN), CHUNK);
    assert.equal(failedChunkUrl(new TypeError(`error loading dynamically imported module: ${CHUNK}`), ORIGIN), CHUNK);
  });

  test('resolves the relative asset paths of preload errors', () => {
    assert.equal(
      failedChunkUrl(new Error('Unable to preload CSS for /assets/HomePage-abc123.css'), ORIGIN),
      `${ORIGIN}/assets/HomePage-abc123.css`,
    );
  });

  test('ignores other origins, paths outside /assets/ and messages without a URL', () => {
    assert.equal(failedChunkUrl(new Error('Failed: https://evil.example/assets/x.js'), ORIGIN), undefined);
    assert.equal(failedChunkUrl(new Error(`Failed: ${ORIGIN}/api/orders`), ORIGIN), undefined);
    assert.equal(failedChunkUrl(new Error('Importing a module script failed.'), ORIGIN), undefined);
    assert.equal(failedChunkUrl(undefined, ORIGIN), undefined);
  });

  test('skips a foreign URL and finds the same-origin chunk after it', () => {
    assert.equal(failedChunkUrl(`https://cdn.example/a.js then ${CHUNK}`, ORIGIN), CHUNK);
  });
});

describe('recoverFromChunkError', () => {
  test('refetches the failed chunk, then reloads once', async () => {
    const { deps, calls } = fakeDependencies();
    assert.equal(await recoverFromChunkError(new TypeError(`Failed to fetch: ${CHUNK}`), deps), true);
    assert.deepEqual(calls, [`refetch ${CHUNK}`, 'reload']);
  });

  test('still refetches when the guard blocks the reload', async () => {
    const { deps, calls } = fakeDependencies();
    await recoverFromChunkError(new TypeError(`Failed to fetch: ${CHUNK}`), deps);
    calls.length = 0;
    assert.equal(await recoverFromChunkError(new TypeError(`Failed to fetch: ${CHUNK}`), deps), false);
    assert.deepEqual(calls, [`refetch ${CHUNK}`]);
  });

  test('reloads even when the refetch fails or there is no URL', async () => {
    const failing = fakeDependencies({ refetch: () => Promise.reject(new TypeError('offline')) });
    assert.equal(await recoverFromChunkError(new TypeError(`Failed to fetch: ${CHUNK}`), failing.deps), true);
    assert.deepEqual(failing.calls, ['reload']);

    const noUrl = fakeDependencies();
    assert.equal(await recoverFromChunkError(new Error('Importing a module script failed.'), noUrl.deps), true);
    assert.deepEqual(noUrl.calls, ['reload']);
  });

  test('never reloads without storage', async () => {
    const { deps, calls } = fakeDependencies({ storage: undefined });
    assert.equal(await recoverFromChunkError(new TypeError(`Failed to fetch: ${CHUNK}`), deps), false);
    assert.deepEqual(calls, [`refetch ${CHUNK}`]);
  });
});

describe('installPreloadRecovery', () => {
  test('listens for vite:preloadError and refetches with cache "reload"', async () => {
    const listeners = new Map<string, (event: Event) => void>();
    const fetches: { url: string; init: RequestInit }[] = [];
    let reloaded = false;
    installPreloadRecovery({
      addEventListener: (type, listener) => void listeners.set(type, listener),
      location: { origin: ORIGIN, reload: () => void (reloaded = true) },
      sessionStorage: memoryStorage(),
      fetch: (url, init) => {
        fetches.push({ url, init });
        return Promise.resolve();
      },
    });

    const event = Object.assign(new Event('vite:preloadError'), { payload: new TypeError(`Failed: ${CHUNK}`) });
    listeners.get('vite:preloadError')?.(event);
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(fetches.length, 1);
    assert.equal(fetches[0]?.url, CHUNK);
    assert.equal(fetches[0]?.init.cache, 'reload');
    assert.ok(fetches[0]?.init.signal instanceof AbortSignal, 'the refetch has a time limit');
    assert.equal(reloaded, true);
    assert.equal(event.defaultPrevented, false, 'the error is not cancelled, so the Error Boundary can act');
  });
});
