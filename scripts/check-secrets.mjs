// Secret and personal-data scan, in two layers: this script and gitleaks.
// - Fails if any environment variable file exists anywhere in the project folder,
//   tracked or not, or if .gitignore has a "!" rule that could re-include one.
// - Scans file contents for secrets and personal data (including frontend/dist).
// - Runs gitleaks with the project rules.
// Output names the file, line and rule only: it never prints the matched value.
// Usage: node scripts/check-secrets.mjs [--staged]
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';

const SKIPPED_DIRECTORIES = new Set(['node_modules', '.git']);

export function isEnvFileName(name) {
  return (
    name.startsWith('.env') ||
    name.endsWith('.env') ||
    name.includes('.env.') ||
    name.startsWith('.dev.vars') ||
    name === '.vercel'
  );
}

export function findEnvFiles(root) {
  const found = [];
  const pending = [root];
  while (pending.length > 0) {
    const directory = pending.pop();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && SKIPPED_DIRECTORIES.has(entry.name)) continue;
      const fullPath = join(directory, entry.name);
      if (isEnvFileName(entry.name)) found.push(relative(root, fullPath).split(sep).join('/'));
      if (entry.isDirectory()) pending.push(fullPath);
    }
  }
  return found.sort();
}

export function findGitignoreNegations(text) {
  return text
    .split(/\r?\n/)
    .map((line, index) => ({ line: line.trim(), number: index + 1 }))
    .filter(({ line }) => line.startsWith('!'))
    .map(({ number }) => `.gitignore:${number} has a "!" rule; negations are not allowed`);
}

const FAKE_PASSWORD = /not-a-real|^\$\{|^<[^>]+>$/;

export const SECRET_RULES = [
  { id: 'private-key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { id: 'mercadopago-access-token', pattern: /\b(?:APP_USR|TEST)-\d{10,}-\d{6}-[0-9a-f]{32}-\d{6,}\b/ },
  { id: 'stripe-secret-key', pattern: /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/ },
  { id: 'stripe-webhook-secret', pattern: /\bwhsec_[0-9A-Za-z]{16,}\b/ },
  { id: 'neon-password', pattern: /\bnpg_[0-9A-Za-z]{12,}\b/ },
  { id: 'vercel-blob-token', pattern: /\bvercel_blob_rw_[0-9A-Za-z]{8,}_[0-9A-Za-z]{16,}\b/ },
  { id: 'github-token', pattern: /\b(?:gh[pousr]_[0-9A-Za-z]{36}|github_pat_[0-9A-Za-z_]{60,})\b/ },
  { id: 'aws-access-key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'slack-token', pattern: /\bxox[abprs]-[0-9A-Za-z-]{10,}\b/ },
  { id: 'jwt', pattern: /\beyJ[0-9A-Za-z_-]{10,}\.eyJ[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}/ },
  {
    id: 'auth0-client-secret',
    pattern: /AUTH0_CLIENT_SECRET["']?\s*[:=]\s*["']?[0-9A-Za-z_-]{32,}/,
  },
  {
    id: 'generic-secret-assignment',
    pattern: /(?:api[_-]?key|secret|token|password)["']?\s*[:=]\s*["'][0-9A-Za-z_\-/+=]{24,}["']/i,
  },
  {
    id: 'connection-string-with-password',
    pattern: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?):\/\/[^\s:@/'"]*:([^\s@/'"]+)@/,
    allow: (match) => FAKE_PASSWORD.test(match[1] ?? ''),
  },
];

const ALLOWED_EMAIL_DOMAINS = [
  /(^|\.)users\.noreply\.github\.com$/,
  /(^|\.)example\.(com|org|net)$/,
  /\.(test|example|invalid|localhost)$/,
];
const ALLOWED_EMAILS = new Set(['git@github.com', 'noreply@github.com', 'noreply@anthropic.com']);

export const PERSONAL_DATA_RULES = [
  {
    id: 'email-address',
    pattern: /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/,
    allow: (match) => {
      const email = match[0].toLowerCase();
      const domain = (match[1] ?? '').toLowerCase();
      return ALLOWED_EMAILS.has(email) || ALLOWED_EMAIL_DOMAINS.some((rule) => rule.test(domain));
    },
  },
  { id: 'windows-user-path', pattern: /\b[A-Za-z]:[\\/]{1,2}Users[\\/]{1,2}(?!Public\b|<)[^\\/\s'"`]+/i },
  { id: 'unix-home-path', pattern: /(?:^|[\s'"`(])\/(?:Users|home)\/(?!runner\b|<)[A-Za-z0-9._-]+/ },
];

export function scanText(text, rules = [...SECRET_RULES, ...PERSONAL_DATA_RULES]) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    for (const rule of rules) {
      const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`;
      for (const match of line.matchAll(new RegExp(rule.pattern.source, flags))) {
        if (rule.allow?.(match)) continue;
        findings.push({ rule: rule.id, line: index + 1 });
      }
    }
  });
  return findings;
}

function isBinary(buffer) {
  return buffer.subarray(0, 8000).includes(0);
}

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function isGitRepository(root) {
  return spawnSync('git', ['rev-parse', '--git-dir'], { cwd: root, stdio: 'ignore' }).status === 0;
}

function listFiles(directory, root) {
  const files = [];
  const pending = [directory];
  while (pending.length > 0) {
    const current = pending.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory() && SKIPPED_DIRECTORIES.has(entry.name)) continue;
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) pending.push(fullPath);
      else files.push(relative(root, fullPath).split(sep).join('/'));
    }
  }
  return files;
}

function contentSources(root, staged) {
  if (staged) {
    const names = git(root, ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'])
      .split('\0')
      .filter(Boolean);
    return names.map((name) => ({
      name,
      read: () => execFileSync('git', ['show', `:${name}`], { cwd: root, maxBuffer: 64 * 1024 * 1024 }),
    }));
  }
  const names = isGitRepository(root)
    ? git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean)
    : listFiles(root, root);
  const dist = join(root, 'frontend', 'dist');
  if (existsSync(dist)) names.push(...listFiles(dist, root));
  return [...new Set(names)]
    .filter((name) => existsSync(join(root, name)))
    .map((name) => ({ name, read: () => readFileSync(join(root, name)) }));
}

function trackedEnvFiles(root) {
  if (!isGitRepository(root)) return [];
  const names = git(root, ['ls-files', '--cached', '-z']).split('\0').filter(Boolean);
  return names.filter((name) => name.split('/').some(isEnvFileName));
}

function runGitleaks(root, staged) {
  const base = ['--config', '.gitleaks.toml', '--redact', '--no-banner', '--exit-code', '1'];
  const runs = [];
  if (staged) runs.push(['git', '--staged', ...base, '.']);
  else {
    const hasCommits = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: root, stdio: 'ignore' }).status === 0;
    if (hasCommits) runs.push(['git', ...base, '.']);
    if (existsSync(join(root, 'frontend', 'dist'))) runs.push(['dir', ...base, 'frontend/dist']);
  }
  for (const args of runs) {
    const result = spawnSync('gitleaks', args, { cwd: root, stdio: 'inherit' });
    if (result.error) return ['gitleaks is not installed or not on PATH (see CLAUDE.md for the pinned version)'];
    if (result.status !== 0) return [`gitleaks ${args[0]} reported findings`];
  }
  return [];
}

export function checkSecrets(root, { staged = false } = {}) {
  const problems = [];
  for (const file of findEnvFiles(root)) problems.push(`environment variable file found: ${file}`);
  for (const file of trackedEnvFiles(root)) problems.push(`environment variable file is tracked by git: ${file}`);
  const gitignore = join(root, '.gitignore');
  if (existsSync(gitignore)) problems.push(...findGitignoreNegations(readFileSync(gitignore, 'utf8')));
  for (const source of contentSources(root, staged)) {
    const buffer = source.read();
    if (isBinary(buffer)) continue;
    for (const finding of scanText(buffer.toString('utf8'))) {
      problems.push(`${source.name}:${finding.line} matches rule ${finding.rule}`);
    }
  }
  return problems;
}

if (import.meta.main) {
  const root = process.cwd();
  const staged = process.argv.includes('--staged');
  const problems = checkSecrets(root, { staged });
  problems.push(...runGitleaks(root, staged));
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check:secrets: ${problem}`);
    process.exit(1);
  }
  console.log(`check:secrets: no secrets, personal data or environment variable files found (${basename(root)})`);
}
