import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  findForeignEmails,
  findProtectedPushes,
  isAllowedCommitEmail,
  isNoreplyEmail,
  parsePushLines,
  revisionsFor,
} from '../check-git-identity.mjs';

const NOREPLY = ['123', '+someone', '@users.noreply.github.com'].join('');
const PERSONAL = ['someone', '@', 'gmail.com'].join('');
const ZERO = '0'.repeat(40);
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

describe('isNoreplyEmail', () => {
  test('accepts both GitHub noreply formats', () => {
    assert.equal(isNoreplyEmail(NOREPLY), true);
    assert.equal(isNoreplyEmail(['someone', '@users.noreply.github.com'].join('')), true);
  });

  test('rejects personal addresses and look-alike domains', () => {
    assert.equal(isNoreplyEmail(PERSONAL), false);
    assert.equal(isNoreplyEmail(['someone', '@users.noreply.github.com.evil.test'].join('')), false);
    assert.equal(isNoreplyEmail(''), false);
  });

  test('accepts bot noreply logins such as Dependabot', () => {
    assert.equal(isNoreplyEmail(['49699333+dependabot[bot]', '@users.noreply.github.com'].join('')), true);
  });

  test('git config must use a personal noreply address, not the GitHub web committer', () => {
    assert.equal(isNoreplyEmail(['noreply', '@github.com'].join('')), false);
  });
});

describe('isAllowedCommitEmail', () => {
  test('allows noreply addresses and the GitHub web committer only', () => {
    assert.equal(isAllowedCommitEmail(NOREPLY), true);
    assert.equal(isAllowedCommitEmail(['noreply', '@github.com'].join('')), true);
    assert.equal(isAllowedCommitEmail(['someone', '@github.com'].join('')), false);
    assert.equal(isAllowedCommitEmail(PERSONAL), false);
  });
});

describe('push parsing', () => {
  const stdin = `refs/heads/main ${A} refs/heads/main ${B}\nrefs/heads/main ${A} refs/heads/qa ${ZERO}\n\n`;

  test('parses one update per line', () => {
    assert.deepEqual(parsePushLines(stdin), [
      { localRef: 'refs/heads/main', localSha: A, remoteRef: 'refs/heads/main', remoteSha: B },
      { localRef: 'refs/heads/main', localSha: A, remoteRef: 'refs/heads/qa', remoteSha: ZERO },
    ]);
  });

  test('blocks direct pushes to qa and production only', () => {
    const updates = [
      ...parsePushLines(stdin),
      { localRef: 'x', localSha: A, remoteRef: 'refs/heads/production', remoteSha: B },
    ];
    assert.deepEqual(findProtectedPushes(updates), [
      'direct pushes to qa are not allowed',
      'direct pushes to production are not allowed',
    ]);
  });

  test('selects the outgoing commits for updates, new branches and deletions', () => {
    assert.deepEqual(revisionsFor({ localSha: A, remoteSha: B }), [`${B}..${A}`]);
    assert.deepEqual(revisionsFor({ localSha: A, remoteSha: ZERO }), [A, '--not', '--remotes']);
    assert.equal(revisionsFor({ localSha: ZERO, remoteSha: B }), null);
  });
});

describe('findForeignEmails', () => {
  test('checks author and committer of every commit', () => {
    const lines = [`${A} ${NOREPLY} ${NOREPLY}`, `${B} ${PERSONAL} ${NOREPLY}`, `${A} ${NOREPLY} ${PERSONAL}`, ''];
    assert.deepEqual(findForeignEmails(lines), [
      `commit ${B.slice(0, 12)} has an author email that is not noreply`,
      `commit ${A.slice(0, 12)} has a committer email that is not noreply`,
    ]);
  });

  test('never prints the offending address', () => {
    const [problem] = findForeignEmails([`${B} ${PERSONAL} ${NOREPLY}`]);
    assert.ok(!problem.includes(PERSONAL));
  });
});
