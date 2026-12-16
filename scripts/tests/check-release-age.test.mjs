import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { evaluateAges, listLockfilePackages, parseExcludes } from '../check-release-age.mjs';

const REGISTRY = 'https://registry.npmjs.org';
const DAY_MS = 24 * 60 * 60 * 1000;

describe('listLockfilePackages', () => {
  test('lists registry packages once, including nested and scoped ones', () => {
    const lockfile = {
      packages: {
        '': { name: 'root' },
        backend: { version: '0.0.0' },
        'node_modules/backend': { resolved: 'backend', link: true },
        'node_modules/a': { version: '1.0.0', resolved: `${REGISTRY}/a/-/a-1.0.0.tgz` },
        'node_modules/b/node_modules/a': { version: '1.0.0', resolved: `${REGISTRY}/a/-/a-1.0.0.tgz` },
        'node_modules/c/node_modules/a': { version: '2.0.0', resolved: `${REGISTRY}/a/-/a-2.0.0.tgz` },
        'node_modules/@scope/pkg': { version: '3.1.0', resolved: `${REGISTRY}/@scope/pkg/-/pkg-3.1.0.tgz` },
        'node_modules/alias': {
          name: 'real-name',
          version: '1.0.0',
          resolved: `${REGISTRY}/real-name/-/real-name-1.0.0.tgz`,
        },
        'node_modules/from-git': { version: '1.0.0', resolved: 'git+ssh://git@github.com/x/y.git' },
      },
    };
    assert.deepEqual(listLockfilePackages(lockfile), [
      { name: '@scope/pkg', version: '3.1.0' },
      { name: 'a', version: '1.0.0' },
      { name: 'a', version: '2.0.0' },
      { name: 'real-name', version: '1.0.0' },
    ]);
  });
});

describe('parseExcludes', () => {
  test('collects every --exclude flag and ignores other arguments', () => {
    assert.deepEqual(
      [...parseExcludes(['--exclude=eslint', '--verbose', '--exclude=@scope/pkg'])],
      ['eslint', '@scope/pkg'],
    );
  });
});

describe('evaluateAges', () => {
  const now = Date.parse('2026-11-20T00:00:00Z');
  const packages = [
    { name: 'old', version: '1.0.0' },
    { name: 'boundary', version: '1.0.0' },
    { name: 'fresh', version: '1.0.0' },
    { name: 'excepted', version: '2.0.0' },
    { name: 'missing', version: '1.0.0' },
  ];
  const publishTimes = new Map([
    ['old@1.0.0', now - 100 * DAY_MS],
    ['boundary@1.0.0', now - 14 * DAY_MS],
    ['fresh@1.0.0', now - 3 * DAY_MS],
    ['excepted@2.0.0', now - 5 * DAY_MS],
  ]);

  test('flags packages younger than the window and unknown publish dates', () => {
    const result = evaluateAges(packages, publishTimes, {
      now,
      minDays: 14,
      excludes: new Set(['excepted', 'unused']),
    });
    assert.deepEqual(result.tooRecent, [{ name: 'fresh', version: '1.0.0', ageDays: 3 }]);
    assert.deepEqual(result.excluded, [{ name: 'excepted', version: '2.0.0', ageDays: 5 }]);
    assert.deepEqual(result.unknown, ['missing@1.0.0']);
    assert.deepEqual(result.unusedExcludes, ['unused']);
  });

  test('a package exactly at the window boundary passes', () => {
    const result = evaluateAges([{ name: 'boundary', version: '1.0.0' }], publishTimes, {
      now,
      minDays: 14,
      excludes: new Set(),
    });
    assert.deepEqual(result.tooRecent, []);
  });
});
