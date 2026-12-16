// Git identity and push guard, used by the git hooks and CI.
//   --config            fails unless `git config user.email` is a GitHub noreply address.
//   --push              reads the pre-push lines from stdin; fails on a push to a protected
//                       branch or on any outgoing commit whose author or committer email is
//                       not a GitHub noreply address.
//   --range=<a>..<b>    checks the author and committer of every commit in a range (CI).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// A GitHub noreply address: "<id>+<login>@..." or the older "<login>@...", where bot
// accounts such as Dependabot use a "<name>[bot]" login.
const NOREPLY = /^(?:[0-9]+\+)?[A-Za-z0-9-]+(?:\[bot\])?@users\.noreply\.github\.com$/;
// GitHub's own committer identity for commits made on github.com (for example PR merges).
const GITHUB_WEB_COMMITTER = 'noreply@github.com';
const ZERO_SHA = /^0+$/;
const PROTECTED_BRANCHES = new Set(['refs/heads/qa', 'refs/heads/production']);

export function isNoreplyEmail(email) {
  return NOREPLY.test(email.trim());
}

export function isAllowedCommitEmail(email) {
  return isNoreplyEmail(email) || email.trim() === GITHUB_WEB_COMMITTER;
}

export function parsePushLines(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length === 4)
    .map(([localRef, localSha, remoteRef, remoteSha]) => ({ localRef, localSha, remoteRef, remoteSha }));
}

export function findProtectedPushes(updates) {
  return updates
    .filter((update) => PROTECTED_BRANCHES.has(update.remoteRef))
    .map((update) => `direct pushes to ${update.remoteRef.replace('refs/heads/', '')} are not allowed`);
}

// Revision arguments that select the commits a push would add to the remote.
export function revisionsFor(update) {
  if (ZERO_SHA.test(update.localSha)) return null;
  if (ZERO_SHA.test(update.remoteSha)) return [update.localSha, '--not', '--remotes'];
  return [`${update.remoteSha}..${update.localSha}`];
}

// `lines` come from `git log --format=%H %ae %ce`.
export function findForeignEmails(lines) {
  const problems = [];
  for (const line of lines) {
    const [sha, author, committer] = line.trim().split(/\s+/);
    if (!sha) continue;
    if (!isAllowedCommitEmail(author ?? '')) {
      problems.push(`commit ${sha.slice(0, 12)} has an author email that is not noreply`);
    }
    if (!isAllowedCommitEmail(committer ?? '')) {
      problems.push(`commit ${sha.slice(0, 12)} has a committer email that is not noreply`);
    }
  }
  return problems;
}

function commitLines(revisions) {
  return execFileSync('git', ['log', '--format=%H %ae %ce', ...revisions], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
}

function checkConfig() {
  const email = execFileSync('git', ['config', 'user.email'], { encoding: 'utf8' }).trim();
  return isNoreplyEmail(email) ? [] : ['git config user.email must be your GitHub noreply address'];
}

function checkPush(stdinText) {
  const updates = parsePushLines(stdinText);
  const problems = findProtectedPushes(updates);
  if (problems.length > 0) return problems;
  for (const update of updates) {
    const revisions = revisionsFor(update);
    if (revisions) problems.push(...findForeignEmails(commitLines(revisions)));
  }
  return problems;
}

function main() {
  const args = process.argv.slice(2);
  const rangeArg = args.find((arg) => arg.startsWith('--range='));
  let problems;
  if (args.includes('--config')) problems = checkConfig();
  else if (args.includes('--push')) problems = checkPush(readFileSync(0, 'utf8'));
  else if (rangeArg) problems = findForeignEmails(commitLines([rangeArg.slice('--range='.length)]));
  else {
    console.error('usage: check-git-identity.mjs --config | --push | --range=<a>..<b>');
    process.exit(2);
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check-git-identity: ${problem}`);
    process.exit(1);
  }
  console.log('check-git-identity: ok');
}

if (import.meta.main) main();
