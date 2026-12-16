// Claude Code PreToolUse hook for Bash and PowerShell. Deterministically denies:
//   - skipping git hooks (--no-verify, or -n on commit);
//   - force pushes (--force, -f, --force-with-lease, --force-if-includes, +refspec);
//   - pushes to the qa or production branches;
//   - changing core.hooksPath (git config or git -c).
// Reads the hook JSON on stdin; prints a deny decision as JSON, or nothing to allow.
import { readFileSync } from 'node:fs';

const PROTECTED_BRANCHES = new Set(['qa', 'production']);
const FORCE_FLAGS = new Set(['--force', '-f', '--force-with-lease', '--force-if-includes']);
const HOOKS_PATH_REASON = 'changing core.hooksPath is not allowed: the versioned git hooks must always run';

// Splits a command line into simple commands and their words, honoring quotes.
export function splitCommands(commandLine) {
  const commands = [];
  let words = [];
  let word = '';
  let quote = null;
  let inWord = false;
  const endWord = () => {
    if (inWord) words.push(word);
    word = '';
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length > 0) commands.push(words);
    words = [];
  };
  for (const char of commandLine) {
    if (quote) {
      if (char === quote) quote = null;
      else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      inWord = true;
    } else if (';&|\n'.includes(char)) endCommand();
    else if (/\s/.test(char)) endWord();
    else {
      word += char;
      inWord = true;
    }
  }
  endCommand();
  return commands;
}

function isGit(word) {
  return /(^|[\\/])git(\.exe)?$/i.test(word);
}

// Returns the git subcommand, its arguments and any `-c key=value` options.
function parseGit(words) {
  const configOverrides = [];
  let index = 1;
  while (index < words.length && words[index].startsWith('-')) {
    const option = words[index];
    if (option === '-c') configOverrides.push(words[index + 1] ?? '');
    index += option === '-c' || option === '-C' ? 2 : 1;
  }
  return { subcommand: words[index], args: words.slice(index + 1), configOverrides };
}

function pushTargetsProtectedBranch(args) {
  return args.some((arg) => {
    const destination = arg.includes(':') ? arg.slice(arg.lastIndexOf(':') + 1) : arg;
    const branch = destination.replace(/^\+/, '').replace(/^refs\/heads\//, '');
    return PROTECTED_BRANCHES.has(branch);
  });
}

function isForcePush(args) {
  return args.some((arg) => FORCE_FLAGS.has(arg) || arg.startsWith('--force-with-lease=') || arg.startsWith('+'));
}

function skipsHooks(subcommand, args) {
  if (args.includes('--no-verify')) return true;
  return subcommand === 'commit' && args.some((arg) => /^-[A-Za-z]*n[A-Za-z]*$/.test(arg));
}

function changesHooksPath(subcommand, args) {
  if (subcommand !== 'config') return false;
  const keyIndex = args.findIndex((arg) => arg.toLowerCase() === 'core.hookspath');
  if (keyIndex === -1) return false;
  const readOnly = args.some((arg) => ['--get', '--get-all', 'get'].includes(arg));
  const hasValue = keyIndex < args.length - 1;
  const modifies = args.some((arg) => /^(--unset|--unset-all|--replace-all|--add|set|unset)$/.test(arg));
  return !readOnly && (hasValue || modifies);
}

function evaluateGit(words) {
  const { subcommand, args, configOverrides } = parseGit(words);
  if (configOverrides.some((override) => override.toLowerCase().startsWith('core.hookspath'))) return HOOKS_PATH_REASON;
  if (skipsHooks(subcommand, args)) return 'skipping the git hooks (--no-verify) is not allowed';
  if (subcommand === 'push' && isForcePush(args)) return 'force pushes are not allowed';
  if (subcommand === 'push' && pushTargetsProtectedBranch(args)) {
    return 'pushes to qa or production are not allowed: promotions go through a PR';
  }
  if (changesHooksPath(subcommand, args)) return HOOKS_PATH_REASON;
  return null;
}

// Returns the reason to deny the command, or null to allow it.
export function evaluateCommand(commandLine) {
  for (const words of splitCommands(commandLine)) {
    const gitIndex = words.findIndex(isGit);
    if (gitIndex === -1) continue;
    const reason = evaluateGit(words.slice(gitIndex));
    if (reason) return reason;
  }
  return null;
}

function deny(reason) {
  const output = {
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
  };
  process.stdout.write(JSON.stringify(output));
}

if (import.meta.main) {
  let command = '';
  try {
    command = String(JSON.parse(readFileSync(0, 'utf8')).tool_input?.command ?? '');
    const reason = evaluateCommand(command);
    if (reason) deny(reason);
  } catch {
    // Fail closed only for git commands, so a parsing problem never unlocks a git action.
    if (/\bgit\b/i.test(command)) deny('the git guard could not evaluate this command');
  }
}
