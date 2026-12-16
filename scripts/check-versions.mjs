// Fails when a dependency is not pinned to an exact version, when the lockfile is
// missing, or when .npmrc lost one of the settings that enforce the version policy.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'];
const REQUIRED_NPMRC = { 'save-exact': 'true', 'engine-strict': 'true', 'min-release-age': '14' };

export function findNonExactDependencies(manifest, label) {
  const problems = [];
  for (const field of DEPENDENCY_FIELDS) {
    for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
      if (!EXACT_VERSION.test(spec)) {
        problems.push(`${label}: ${field}.${name} is "${spec}", expected an exact version`);
      }
    }
  }
  return problems;
}

export function parseNpmrc(text) {
  const settings = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#') || line.startsWith(';')) continue;
    const separator = line.indexOf('=');
    if (separator === -1) continue;
    settings[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  return settings;
}

export function findNpmrcProblems(text) {
  if (text === undefined) return ['.npmrc is missing'];
  const settings = parseNpmrc(text);
  return Object.entries(REQUIRED_NPMRC)
    .filter(([key, value]) => settings[key] !== value)
    .map(([key, value]) => `.npmrc must contain ${key}=${value}`);
}

function findNvmrcProblems(nodeEngine, nvmrcText) {
  if (nvmrcText === undefined) return ['.nvmrc is missing'];
  const pinned = nvmrcText.trim();
  if (!EXACT_VERSION.test(pinned)) return [`.nvmrc must hold an exact version, found "${pinned}"`];
  const engineMajor = nodeEngine?.match(/^(\d+)\.x$/)?.[1];
  if (engineMajor && pinned.split('.')[0] !== engineMajor) {
    return [`.nvmrc (${pinned}) does not match engines.node (${nodeEngine})`];
  }
  return [];
}

export function findEngineProblems(rootManifest, nvmrcText) {
  const problems = [];
  const nodeEngine = rootManifest.engines?.node;
  if (!nodeEngine) problems.push('package.json: engines.node is missing');
  else if (!/^\d+\.x$/.test(nodeEngine)) problems.push('package.json: engines.node must look like "<major>.x"');
  if (!rootManifest.engines?.npm) problems.push('package.json: engines.npm is missing');
  return [...problems, ...findNvmrcProblems(nodeEngine, nvmrcText)];
}

function readOptional(path) {
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
}

export function checkVersions(root) {
  const rootManifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const problems = [
    ...findNonExactDependencies(rootManifest, 'package.json'),
    ...findNpmrcProblems(readOptional(join(root, '.npmrc'))),
    ...findEngineProblems(rootManifest, readOptional(join(root, '.nvmrc'))),
  ];
  for (const workspace of rootManifest.workspaces ?? []) {
    const manifest = JSON.parse(readFileSync(join(root, workspace, 'package.json'), 'utf8'));
    problems.push(...findNonExactDependencies(manifest, `${workspace}/package.json`));
  }
  if (!existsSync(join(root, 'package-lock.json'))) problems.push('package-lock.json is missing');
  return problems;
}

if (import.meta.main) {
  const problems = checkVersions(process.cwd());
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check:versions: ${problem}`);
    process.exit(1);
  }
  console.log('check:versions: all dependencies are pinned and the version policy is in place');
}
