import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { claimReload, type KeyValueStorage, RELOAD_GUARD_KEY, RELOAD_WINDOW_MS } from '../../src/app/reloadGuard';

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
}

const START = 1_800_000_000_000;

describe('claimReload', () => {
  test('allows the first reload and records its time', () => {
    const storage = memoryStorage();
    assert.equal(claimReload(storage, START), true);
    assert.equal(storage.data.get(RELOAD_GUARD_KEY), String(START));
  });

  test('blocks a second reload inside the window', () => {
    const storage = memoryStorage();
    claimReload(storage, START);
    assert.equal(claimReload(storage, START + 1), false);
    assert.equal(claimReload(storage, START + RELOAD_WINDOW_MS - 1), false);
    assert.equal(storage.data.get(RELOAD_GUARD_KEY), String(START), 'a blocked attempt does not move the window');
  });

  test('allows a reload again once the window has passed', () => {
    const storage = memoryStorage();
    claimReload(storage, START);
    assert.equal(claimReload(storage, START + RELOAD_WINDOW_MS), true);
  });

  test('never reloads without usable storage', () => {
    assert.equal(claimReload(undefined, START), false);
    const throwing: KeyValueStorage = {
      getItem: () => {
        throw new Error('storage disabled');
      },
      setItem: () => undefined,
    };
    assert.equal(claimReload(throwing, START), false);
    const full: KeyValueStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota exceeded');
      },
    };
    assert.equal(claimReload(full, START), false);
  });

  test('treats an unreadable stored value as no previous reload', () => {
    for (const stored of ['', 'not-a-number', '-5', 'Infinity']) {
      assert.equal(claimReload(memoryStorage({ [RELOAD_GUARD_KEY]: stored }), START), true, `stored "${stored}"`);
    }
  });

  test('a chunk that keeps failing reloads at most once per window', () => {
    const storage = memoryStorage();
    const reloads: number[] = [];
    // One failure every 250 ms for one minute.
    for (let now = START; now < START + 60_000; now += 250) {
      if (claimReload(storage, now)) reloads.push(now);
    }
    assert.ok(reloads.length <= 60_000 / RELOAD_WINDOW_MS, `${reloads.length} reloads`);
    for (let index = 1; index < reloads.length; index += 1) {
      assert.ok(reloads[index]! - reloads[index - 1]! >= RELOAD_WINDOW_MS);
    }
  });

  test('a clock that moves back allows one reload and then blocks again', () => {
    const storage = memoryStorage();
    claimReload(storage, START);
    assert.equal(claimReload(storage, START - 60_000), true);
    assert.equal(claimReload(storage, START - 59_000), false);
  });
});
