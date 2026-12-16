// Fails when a third-party package in the lockfile has a license outside the
// permissive allowlist. With --report=<path> it also writes a Markdown report of
// every package and its license.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const ALLOWED_LICENSES = new Set([
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC0-1.0',
  'ISC',
  'MIT',
  'Unlicense',
]);

// Named exceptions: a package (or its per-platform binaries "<name>-<platform>") may use
// exactly this license. Each one is approved explicitly and listed in the output.
export const LICENSE_EXCEPTIONS = [
  // Build-time CSS compiler used by Vite and Tailwind; never shipped to the browser.
  { name: 'lightningcss', license: 'MPL-2.0' },
  // Browser-support data read by the build tools; not code, never shipped to the browser.
  { name: 'caniuse-lite', license: 'CC-BY-4.0' },
];

export function findException(pkg, exceptions = LICENSE_EXCEPTIONS) {
  return exceptions.find(
    (exception) =>
      (pkg.name === exception.name || pkg.name.startsWith(`${exception.name}-`)) && pkg.license === exception.license,
  );
}

function tokenize(expression) {
  return expression.replace(/[()]/g, ' $& ').trim().split(/\s+/);
}

// Evaluates an SPDX expression such as "(MIT OR Apache-2.0) AND BSD-3-Clause".
// "WITH <exception>" clauses keep the base license, since exceptions only add permissions.
export function isAllowedExpression(expression, allowed = ALLOWED_LICENSES) {
  if (typeof expression !== 'string' || expression.trim() === '') return false;
  const tokens = tokenize(expression);
  let position = 0;

  function parsePrimary() {
    const token = tokens[position++];
    if (token === undefined) throw new Error('unexpected end of expression');
    if (token === '(') {
      const value = parseOr();
      if (tokens[position++] !== ')') throw new Error('missing closing parenthesis');
      return value;
    }
    if (tokens[position] === 'WITH') position += 2;
    return allowed.has(token);
  }
  function parseAnd() {
    let value = parsePrimary();
    while (tokens[position] === 'AND') {
      position++;
      value = parsePrimary() && value;
    }
    return value;
  }
  function parseOr() {
    let value = parseAnd();
    while (tokens[position] === 'OR') {
      position++;
      value = parseAnd() || value;
    }
    return value;
  }

  try {
    const value = parseOr();
    return position === tokens.length && value;
  } catch {
    return false;
  }
}

export function listThirdPartyLicenses(lockfile) {
  const seen = new Map();
  for (const [path, entry] of Object.entries(lockfile.packages ?? {})) {
    if (entry.link || !path.includes('node_modules/')) continue;
    const name = entry.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
    seen.set(`${name}@${entry.version}`, { name, version: entry.version, license: entry.license ?? null });
  }
  return [...seen.values()].sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`));
}

export function findLicenseProblems(packages, exceptions = LICENSE_EXCEPTIONS) {
  return packages
    .filter((pkg) => !isAllowedExpression(pkg.license) && !findException(pkg, exceptions))
    .map((pkg) => `${pkg.name}@${pkg.version} has license "${pkg.license ?? 'unknown'}"`);
}

export function listExceptionUses(packages, exceptions = LICENSE_EXCEPTIONS) {
  return packages
    .filter((pkg) => !isAllowedExpression(pkg.license) && findException(pkg, exceptions))
    .map((pkg) => `${pkg.name}@${pkg.version} (${pkg.license})`);
}

export function renderReport(packages, generatedOn) {
  const rows = packages.map((pkg) => `| ${pkg.name} | ${pkg.version} | ${pkg.license ?? 'unknown'} |`);
  return [
    '# Third-party licenses',
    '',
    `Generated on ${generatedOn} from \`package-lock.json\` by \`npm run check:licenses -- --report=<path>\`.`,
    '',
    '| Package | Version | License |',
    '| --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
}

if (import.meta.main) {
  const root = process.cwd();
  const lockfile = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const packages = listThirdPartyLicenses(lockfile);
  const reportArg = process.argv.slice(2).find((arg) => arg.startsWith('--report='));
  if (reportArg) {
    const reportPath = join(root, reportArg.slice('--report='.length));
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, renderReport(packages, new Date().toISOString().slice(0, 10)));
    console.log(`check:licenses: report written to ${reportArg.slice('--report='.length)}`);
  }
  for (const use of listExceptionUses(packages)) console.log(`check:licenses: allowed by named exception: ${use}`);
  const problems = findLicenseProblems(packages);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check:licenses: ${problem}`);
    process.exit(1);
  }
  console.log(`check:licenses: ${packages.length} packages use allowed licenses`);
}
