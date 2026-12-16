import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';
import { evaluateCommand, splitCommands } from '../../.claude/hooks/guard-git.mjs';

const HOOK = fileURLToPath(new URL('../../.claude/hooks/guard-git.mjs', import.meta.url));

describe('splitCommands', () => {
  test('splits on command separators and keeps quoted text together', () => {
    assert.deepEqual(splitCommands(`git add . && git commit -m "fix: a; b" ; npm test | tail`), [
      ['git', 'add', '.'],
      ['git', 'commit', '-m', 'fix: a; b'],
      ['npm', 'test'],
      ['tail'],
    ]);
  });
});

describe('evaluateCommand denies', () => {
  const denied = {
    'git commit --no-verify -m "x"': /--no-verify/,
    'git commit -n -m "x"': /--no-verify/,
    'git commit -anm "x"': /--no-verify/,
    'git push --no-verify origin main': /--no-verify/,
    'git push --force origin main': /force/,
    'git push -f': /force/,
    'git push --force-with-lease origin main': /force/,
    'git push --force-with-lease=main origin main': /force/,
    'git push --force-if-includes origin main': /force/,
    'git push origin +main': /force/,
    'git push origin qa': /qa or production/,
    'git push origin main:production': /qa or production/,
    'git push origin HEAD:refs/heads/qa': /qa or production/,
    'git config core.hooksPath /dev/null': /core\.hooksPath/,
    'git config --unset core.hooksPath': /core\.hooksPath/,
    'git config --local core.HooksPath x': /core\.hooksPath/,
    'git -c core.hooksPath=/dev/null commit -m x': /core\.hooksPath/,
    'npm test; git push -f': /force/,
    'cd repo && "C:\\Program Files\\Git\\cmd\\git.exe" push --force': /force/,
  };
  for (const [command, reason] of Object.entries(denied)) {
    test(command, () => assert.match(evaluateCommand(command) ?? '', reason));
  }
});

describe('evaluateCommand allows', () => {
  const allowed = [
    'git status',
    'git commit -m "Add the cart: no-verify words in a message are fine"',
    'git commit -am "message"',
    'git push origin main',
    'git push',
    'git log --format="%H %ae"',
    'git config core.hooksPath',
    'git config --get core.hooksPath',
    'git config user.email',
    'git -C backend status',
    'npm run verify',
    'echo "git push --force is denied"',
  ];
  for (const command of allowed) {
    test(command, () => assert.equal(evaluateCommand(command), null));
  }
});

describe('hook process', () => {
  const run = (payload) => execFileSync(process.execPath, [HOOK], { input: payload, encoding: 'utf8' });

  test('prints a deny decision for a forbidden command', () => {
    const output = JSON.parse(run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push -f' } })));
    assert.equal(output.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.equal(output.hookSpecificOutput.permissionDecision, 'deny');
  });

  test('prints nothing for an allowed command', () => {
    assert.equal(run(JSON.stringify({ tool_name: 'PowerShell', tool_input: { command: 'git status' } })), '');
  });

  test('prints nothing when the payload is not JSON and has no command', () => {
    assert.equal(run('not json'), '');
  });
});
