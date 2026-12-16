import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  findLicenseProblems,
  isAllowedExpression,
  listExceptionUses,
  listThirdPartyLicenses,
  renderReport,
} from '../check-licenses.mjs';

describe('named license exceptions', () => {
  const packages = [
    { name: 'lightningcss', version: '1.33.0', license: 'MPL-2.0' },
    { name: 'lightningcss-win32-x64-msvc', version: '1.33.0', license: 'MPL-2.0' },
    { name: 'some-library', version: '2.0.0', license: 'MPL-2.0' },
    { name: 'lightningcss-evil', version: '1.0.0', license: 'GPL-3.0-only' },
    { name: 'lightningcssx', version: '1.0.0', license: 'MPL-2.0' },
  ];

  test('allow only the approved package and its platform binaries, with that exact license', () => {
    assert.deepEqual(findLicenseProblems(packages), [
      'some-library@2.0.0 has license "MPL-2.0"',
      'lightningcss-evil@1.0.0 has license "GPL-3.0-only"',
      'lightningcssx@1.0.0 has license "MPL-2.0"',
    ]);
  });

  test('every use of an exception is listed', () => {
    assert.deepEqual(listExceptionUses(packages), [
      'lightningcss@1.33.0 (MPL-2.0)',
      'lightningcss-win32-x64-msvc@1.33.0 (MPL-2.0)',
    ]);
  });
});

describe('isAllowedExpression', () => {
  test('accepts single permissive licenses', () => {
    for (const license of ['MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'BlueOak-1.0.0', '0BSD']) {
      assert.equal(isAllowedExpression(license), true, license);
    }
  });

  test('rejects copyleft, unknown and missing licenses', () => {
    for (const license of [
      'GPL-3.0-only',
      'AGPL-3.0',
      'LGPL-2.1',
      'MPL-2.0',
      'SSPL-1.0',
      'UNLICENSED',
      '',
      null,
      undefined,
    ]) {
      assert.equal(isAllowedExpression(license), false, String(license));
    }
  });

  test('OR needs one allowed side and AND needs both', () => {
    assert.equal(isAllowedExpression('(MIT OR GPL-3.0-only)'), true);
    assert.equal(isAllowedExpression('GPL-3.0-only OR AGPL-3.0'), false);
    assert.equal(isAllowedExpression('MIT AND ISC'), true);
    assert.equal(isAllowedExpression('MIT AND GPL-3.0-only'), false);
    assert.equal(isAllowedExpression('(MIT OR GPL-2.0) AND (ISC OR LGPL-3.0)'), true);
  });

  test('keeps the base license of a WITH clause', () => {
    assert.equal(isAllowedExpression('Apache-2.0 WITH LLVM-exception'), true);
    assert.equal(isAllowedExpression('GPL-2.0 WITH Classpath-exception-2.0'), false);
  });

  test('rejects malformed expressions', () => {
    assert.equal(isAllowedExpression('(MIT OR ISC'), false);
    assert.equal(isAllowedExpression('MIT ISC'), false);
    assert.equal(isAllowedExpression('MIT OR'), false);
  });
});

describe('listThirdPartyLicenses and findLicenseProblems', () => {
  const lockfile = {
    packages: {
      '': { name: 'root' },
      backend: { version: '0.0.0' },
      'node_modules/backend': { link: true },
      'node_modules/ok': { version: '1.0.0', license: 'MIT' },
      'node_modules/x/node_modules/ok': { version: '1.0.0', license: 'MIT' },
      'node_modules/bad': { version: '2.0.0', license: 'GPL-3.0-only' },
      'node_modules/none': { version: '3.0.0' },
    },
  };

  test('lists third-party packages once and skips workspaces', () => {
    assert.deepEqual(
      listThirdPartyLicenses(lockfile).map((pkg) => `${pkg.name}@${pkg.version}`),
      ['bad@2.0.0', 'none@3.0.0', 'ok@1.0.0'],
    );
  });

  test('reports disallowed and unknown licenses', () => {
    assert.deepEqual(findLicenseProblems(listThirdPartyLicenses(lockfile)), [
      'bad@2.0.0 has license "GPL-3.0-only"',
      'none@3.0.0 has license "unknown"',
    ]);
  });

  test('renders a Markdown report with one row per package', () => {
    const report = renderReport(listThirdPartyLicenses(lockfile), '2026-11-20');
    assert.match(report, /^# Third-party licenses/);
    assert.match(report, /\| ok \| 1\.0\.0 \| MIT \|/);
    assert.match(report, /\| none \| 3\.0\.0 \| unknown \|/);
  });
});
