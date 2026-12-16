import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { DOCS_STEPS, FULL_STEPS, selectSteps } from '../verify.mjs';

describe('verify steps', () => {
  test('runs the full gate by default and the short lane with --docs', () => {
    assert.equal(selectSteps([]), FULL_STEPS);
    assert.equal(selectSteps(['--docs']), DOCS_STEPS);
  });

  test('every step is an npm script of the root package', () => {
    const { scripts } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    for (const step of new Set([...FULL_STEPS, ...DOCS_STEPS])) {
      assert.equal(typeof scripts[step], 'string', `missing npm script "${step}"`);
    }
  });

  test('the full gate ends with the dependency and secret checks', () => {
    assert.deepEqual(FULL_STEPS.slice(-5), [
      'check:versions',
      'check:release-age',
      'check:licenses',
      'check:secrets',
      'audit',
    ]);
  });
});
