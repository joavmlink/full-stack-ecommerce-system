// Fails when any package in the lockfile was published less than `min-release-age`
// days ago (read from .npmrc). Documented security exceptions are passed with
// --exclude=<package>. Needs network access to the npm registry.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseNpmrc } from './check-versions.mjs';

const REGISTRY = 'https://registry.npmjs.org';
const DAY_MS = 24 * 60 * 60 * 1000;
const CONCURRENCY = 8;
const REQUEST_TIMEOUT_MS = 30_000;

export function listLockfilePackages(lockfile) {
  const seen = new Map();
  for (const [path, entry] of Object.entries(lockfile.packages ?? {})) {
    if (path === '' || entry.link || !path.includes('node_modules/')) continue;
    if (typeof entry.resolved !== 'string' || !entry.resolved.startsWith(`${REGISTRY}/`)) continue;
    const name = entry.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
    seen.set(`${name}@${entry.version}`, { name, version: entry.version });
  }
  return [...seen.values()].sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`));
}

export function parseExcludes(argv) {
  return new Set(argv.filter((arg) => arg.startsWith('--exclude=')).map((arg) => arg.slice('--exclude='.length)));
}

export function evaluateAges(packages, publishTimes, { now, minDays, excludes }) {
  const tooRecent = [];
  const excluded = [];
  const unknown = [];
  for (const { name, version } of packages) {
    const published = publishTimes.get(`${name}@${version}`);
    if (published === undefined) {
      unknown.push(`${name}@${version}`);
      continue;
    }
    const ageDays = (now - published) / DAY_MS;
    if (ageDays >= minDays) continue;
    const item = { name, version, ageDays: Math.floor(ageDays * 10) / 10 };
    (excludes.has(name) ? excluded : tooRecent).push(item);
  }
  const usedExcludes = new Set(excluded.map((item) => item.name));
  const unusedExcludes = [...excludes].filter((name) => !usedExcludes.has(name));
  return { tooRecent, excluded, unknown, unusedExcludes };
}

async function fetchPublishTimes(name) {
  const encoded = name.startsWith('@') ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name);
  const response = await fetch(`${REGISTRY}/${encoded}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`registry answered ${response.status} for ${name}`);
  const document = await response.json();
  return document.time ?? {};
}

async function collectPublishTimes(packages) {
  const names = [...new Set(packages.map((pkg) => pkg.name))];
  const timesByName = new Map();
  let next = 0;
  async function worker() {
    while (next < names.length) {
      const name = names[next++];
      timesByName.set(name, await fetchPublishTimes(name));
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const publishTimes = new Map();
  for (const { name, version } of packages) {
    const iso = timesByName.get(name)?.[version];
    if (iso) publishTimes.set(`${name}@${version}`, Date.parse(iso));
  }
  return publishTimes;
}

async function main() {
  const root = process.cwd();
  const minDays = Number(parseNpmrc(readFileSync(join(root, '.npmrc'), 'utf8'))['min-release-age'] ?? 14);
  const lockfile = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const packages = listLockfilePackages(lockfile);
  const excludes = parseExcludes(process.argv.slice(2));
  const publishTimes = await collectPublishTimes(packages);
  const result = evaluateAges(packages, publishTimes, { now: Date.now(), minDays, excludes });

  for (const item of result.excluded) {
    console.log(`check:release-age: allowed by exception: ${item.name}@${item.version} (${item.ageDays} days)`);
  }
  for (const name of result.unusedExcludes) {
    console.warn(`check:release-age: the exception for ${name} is no longer needed; remove it`);
  }
  const failures = [
    ...result.tooRecent.map((item) => `${item.name}@${item.version} is ${item.ageDays} days old (minimum ${minDays})`),
    ...result.unknown.map((id) => `${id} has no publish date in the registry`),
  ];
  if (failures.length > 0) {
    for (const failure of failures) console.error(`check:release-age: ${failure}`);
    process.exit(1);
  }
  const exceptions = result.excluded.length;
  console.log(
    `check:release-age: ${packages.length - exceptions} packages are at least ${minDays} days old` +
      (exceptions > 0 ? `, ${exceptions} allowed by documented security exceptions` : ''),
  );
}

if (import.meta.main) await main();
