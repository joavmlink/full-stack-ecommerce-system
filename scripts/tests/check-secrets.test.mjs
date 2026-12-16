// Fake secrets are assembled at runtime so that this file never contains a value
// that the scanners would flag.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { checkSecrets, findEnvFiles, findGitignoreNegations, isEnvFileName, scanText } from '../check-secrets.mjs';

const join_ = (...parts) => parts.join('');
const rulesIn = (text) => scanText(text).map((finding) => finding.rule);

describe('isEnvFileName', () => {
  const envNames = [
    '.env',
    '.env.local',
    '.env.development',
    '.env.production',
    '.env.test',
    '.env.example',
    '.env.sample',
    '.env.template',
    '.env.dist',
    '.env.bak',
    '.envrc',
    'backend.env',
    'backend.env.local',
    '.dev.vars',
    '.dev.vars.production',
    '.vercel',
  ];
  for (const name of envNames) {
    test(`treats ${name} as an environment variable file`, () => assert.equal(isEnvFileName(name), true));
  }

  for (const name of ['env.ts', 'config.ts', 'vite-env.d.ts', 'environment.md', 'README.md', 'vercel.json']) {
    test(`does not flag ${name}`, () => assert.equal(isEnvFileName(name), false));
  }
});

describe('findGitignoreNegations', () => {
  test('flags every "!" rule with its line number', () => {
    assert.deepEqual(findGitignoreNegations('.env*\n!.env.example\n# comment\n  !keep.txt\n'), [
      '.gitignore:2 has a "!" rule; negations are not allowed',
      '.gitignore:4 has a "!" rule; negations are not allowed',
    ]);
    assert.deepEqual(findGitignoreNegations('.env*\n*.env\n'), []);
  });
});

describe('scanText secret rules', () => {
  const cases = {
    'private-key': join_('-----BEGIN ', 'RSA PRIVATE KEY-----'),
    'mercadopago-access-token': join_('APP_USR', '-1234567890123456-123456-', 'a'.repeat(32), '-123456789'),
    'stripe-secret-key': join_('sk_', 'live_', 'A'.repeat(24)),
    'stripe-webhook-secret': join_('whsec', '_', 'B'.repeat(24)),
    'neon-password': join_('npg', '_', 'C'.repeat(16)),
    'vercel-blob-token': join_('vercel_blob', '_rw_', 'D'.repeat(16), '_', 'E'.repeat(30)),
    'github-token': join_('ghp', '_', 'F'.repeat(36)),
    'aws-access-key': join_('AKIA', 'G'.repeat(16)),
    'slack-token': join_('xoxb', '-', '1'.repeat(12)),
    jwt: join_('eyJ', 'h'.repeat(12), '.eyJ', 'i'.repeat(12), '.', 'j'.repeat(12)),
    'auth0-client-secret': join_('AUTH0_CLIENT', '_SECRET=', 'k'.repeat(40)),
    'generic-secret-assignment': join_('api', '_key: "', 'L'.repeat(30), '"'),
    'connection-string-with-password': join_('postgresql', '://app:', 'S3cr3tValue', '@db.host/app'),
  };
  for (const [rule, text] of Object.entries(cases)) {
    test(`detects ${rule}`, () => assert.ok(rulesIn(`const value = ${text};`).includes(rule)));
  }

  test('reports the line number and never the matched value', () => {
    const text = join_('first line\nsecond ', 'ghp', '_', 'F'.repeat(36));
    assert.deepEqual(scanText(text), [{ rule: 'github-token', line: 2 }]);
  });

  test('detects a connection string with a password and an empty user name', () => {
    assert.deepEqual(rulesIn(join_('redis', '://:', 'S3cr3tPass99', '@localhost:6379')), [
      'connection-string-with-password',
    ]);
  });

  test('allows obviously fake connection strings and placeholders', () => {
    assert.deepEqual(rulesIn(join_('redis', '://:', '$', '{REDIS_PASSWORD}', '@localhost:6379')), []);
    assert.deepEqual(rulesIn(join_('redis', '://localhost:6379/0')), []);
    assert.deepEqual(rulesIn(join_('postgresql', '://app_user:not-a-real-password@127.0.0.1:5432/app')), []);
    assert.deepEqual(rulesIn(join_('postgresql', '://<user>:<password>@<host>/<db>')), []);
    assert.deepEqual(rulesIn(join_('postgresql', '://127.0.0.1:5432/app')), []);
  });
});

describe('scanText personal data rules', () => {
  test('detects personal email addresses', () => {
    assert.deepEqual(rulesIn(join_('contact: someone', '@', 'gmail.com')), ['email-address']);
    assert.deepEqual(rulesIn(join_('contact: someone', '@', 'github.com')), ['email-address']);
  });

  test('allows noreply, example and test domains', () => {
    for (const email of [
      join_('123+someone', '@', 'users.noreply.github.com'),
      join_('noreply', '@', 'anthropic.com'),
      join_('admin', '@', 'example.com'),
      join_('buyer', '@', 'shop.test'),
      join_('git', '@', 'github.com'),
      join_('noreply', '@', 'github.com'),
    ]) {
      assert.deepEqual(rulesIn(email), [], email);
    }
  });

  test('does not mistake package specifiers for email addresses', () => {
    assert.deepEqual(rulesIn('"@types/node": "26.6.6", react@19.3.1, import x from "@vercel/blob"'), []);
  });

  test('detects user folders on Windows, macOS and Linux', () => {
    assert.deepEqual(rulesIn(['C:', 'Users', 'someone', 'project'].join('\\')), ['windows-user-path']);
    assert.deepEqual(rulesIn(join_('cd ', '/Users', '/someone/project')), ['unix-home-path']);
    assert.deepEqual(rulesIn(join_('cd ', '/home', '/someone/project')), ['unix-home-path']);
  });

  test('allows placeholders, the public folder and the CI runner home', () => {
    assert.deepEqual(rulesIn(['C:', 'Users', '<you>', 'project'].join('\\')), []);
    assert.deepEqual(rulesIn(['C:', 'Users', 'Public'].join('\\')), []);
    assert.deepEqual(rulesIn(join_('cd ', '/home', '/runner/work')), []);
  });
});

describe('checkSecrets on a project folder', () => {
  const root = mkdtempSync(join(tmpdir(), 'check-secrets-'));
  after(() => rmSync(root, { recursive: true, force: true }));

  test('finds environment files in nested folders but not inside node_modules', () => {
    mkdirSync(join(root, 'backend'), { recursive: true });
    mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });
    mkdirSync(join(root, '.vercel'));
    writeFileSync(join(root, 'backend', '.env.example'), '');
    writeFileSync(join(root, 'node_modules', 'pkg', '.env'), '');
    assert.deepEqual(findEnvFiles(root), ['.vercel', 'backend/.env.example']);
  });

  test('reports environment files, tracked environment files, negations and content findings', () => {
    execFileSync('git', ['init', '-q'], { cwd: root });
    writeFileSync(join(root, '.gitignore'), '!.env.example\n');
    writeFileSync(join(root, 'notes.md'), join_('token ', 'ghp', '_', 'F'.repeat(36), '\n'));
    execFileSync('git', ['add', '-f', 'backend/.env.example', '.gitignore', 'notes.md'], { cwd: root });

    const problems = checkSecrets(root);
    assert.ok(problems.includes('environment variable file found: backend/.env.example'));
    assert.ok(problems.includes('environment variable file is tracked by git: backend/.env.example'));
    assert.ok(problems.includes('.gitignore:1 has a "!" rule; negations are not allowed'));
    assert.ok(problems.includes('notes.md:1 matches rule github-token'));

    const stagedProblems = checkSecrets(root, { staged: true });
    assert.ok(stagedProblems.includes('notes.md:1 matches rule github-token'));
  });

  test('scans the frontend build output even though it is ignored', () => {
    mkdirSync(join(root, 'frontend', 'dist', 'assets'), { recursive: true });
    writeFileSync(
      join(root, 'frontend', 'dist', 'assets', 'index.js'),
      join_('const k="', 'sk_', 'live_', 'A'.repeat(24), '"'),
    );
    assert.ok(checkSecrets(root).includes('frontend/dist/assets/index.js:1 matches rule stripe-secret-key'));
  });

  test('passes on a clean folder', () => {
    const clean = mkdtempSync(join(tmpdir(), 'check-secrets-clean-'));
    try {
      writeFileSync(join(clean, 'index.js'), 'export const answer = 42;\n');
      assert.deepEqual(checkSecrets(clean), []);
    } finally {
      rmSync(clean, { recursive: true, force: true });
    }
  });
});
