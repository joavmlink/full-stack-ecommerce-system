import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import {
  checkVersions,
  findEngineProblems,
  findNonExactDependencies,
  findNpmrcProblems,
  parseNpmrc,
} from '../check-versions.mjs';

describe('findNonExactDependencies', () => {
  test('accepts exact versions, including prereleases', () => {
    const manifest = { dependencies: { a: '1.2.3' }, devDependencies: { b: '4.0.0-beta.1' } };
    assert.deepEqual(findNonExactDependencies(manifest, 'package.json'), []);
  });

  test('rejects ranges, tags and urls in every dependency field', () => {
    const manifest = {
      dependencies: { caret: '^1.0.0', tilde: '~1.0.0' },
      devDependencies: { tag: 'latest', star: '*' },
      optionalDependencies: { url: 'github:user/repo', range: '>=1 <2' },
    };
    const problems = findNonExactDependencies(manifest, 'package.json');
    assert.equal(problems.length, 6);
    assert.match(problems[0], /dependencies\.caret is "\^1\.0\.0"/);
  });
});

describe('npmrc', () => {
  test('parses keys and ignores comments and blank lines', () => {
    assert.deepEqual(parseNpmrc('# comment\n\nsave-exact = true\r\n; other\nmin-release-age=14'), {
      'save-exact': 'true',
      'min-release-age': '14',
    });
  });

  test('requires every policy setting', () => {
    assert.deepEqual(findNpmrcProblems('save-exact=true\nengine-strict=true\nmin-release-age=14\n'), []);
    assert.deepEqual(findNpmrcProblems(undefined), ['.npmrc is missing']);
    const problems = findNpmrcProblems('save-exact=true\nmin-release-age=7\n');
    assert.deepEqual(problems, ['.npmrc must contain engine-strict=true', '.npmrc must contain min-release-age=14']);
  });
});

describe('findEngineProblems', () => {
  const manifest = { engines: { node: '26.x', npm: '>=11.20 <12' } };

  test('accepts a pinned .nvmrc that matches the engine major', () => {
    assert.deepEqual(findEngineProblems(manifest, '26.13.1\n'), []);
  });

  test('rejects a mismatched or loose .nvmrc', () => {
    assert.match(findEngineProblems(manifest, '24.1.0')[0], /does not match/);
    assert.match(findEngineProblems(manifest, 'lts/*')[0], /exact version/);
    assert.deepEqual(findEngineProblems(manifest, undefined), ['.nvmrc is missing']);
  });

  test('requires engines.node in "<major>.x" form and engines.npm', () => {
    assert.match(findEngineProblems({ engines: { node: '>=26' } }, '26.0.0').join('\n'), /engines\.npm is missing/);
    assert.match(findEngineProblems({ engines: { node: '>=26', npm: '11' } }, '26.0.0')[0], /<major>\.x/);
    assert.match(findEngineProblems({}, '26.0.0')[0], /engines\.node is missing/);
  });
});

describe('checkVersions', () => {
  const root = mkdtempSync(join(tmpdir(), 'check-versions-'));
  after(() => rmSync(root, { recursive: true, force: true }));

  test('reports workspace ranges and a missing lockfile', () => {
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({
        workspaces: ['app'],
        engines: { node: '26.x', npm: '>=11 <12' },
        devDependencies: { a: '1.0.0' },
      }),
    );
    writeFileSync(join(root, '.npmrc'), 'save-exact=true\nengine-strict=true\nmin-release-age=14\n');
    writeFileSync(join(root, '.nvmrc'), '26.13.1\n');
    mkdirSync(join(root, 'app'));
    writeFileSync(join(root, 'app', 'package.json'), JSON.stringify({ dependencies: { b: '^2.0.0' } }));

    assert.deepEqual(checkVersions(root), [
      'app/package.json: dependencies.b is "^2.0.0", expected an exact version',
      'package-lock.json is missing',
    ]);

    writeFileSync(join(root, 'app', 'package.json'), JSON.stringify({ dependencies: { b: '2.0.0' } }));
    writeFileSync(join(root, 'package-lock.json'), '{}');
    assert.deepEqual(checkVersions(root), []);
  });
});
