// Runs the full verification gate in order and stops at the first failure.
// `--docs` runs the short lane for documentation-only changes (typecheck + secrets).
import { spawnSync } from 'node:child_process';

export const FULL_STEPS = [
  'typecheck',
  'lint',
  'format:check',
  'build',
  'test',
  'test:e2e',
  'test:e2e:prod',
  'check:versions',
  'check:release-age',
  'check:licenses',
  'check:secrets',
  'audit',
];

export const DOCS_STEPS = ['typecheck', 'check:secrets'];

export function selectSteps(argv) {
  return argv.includes('--docs') ? DOCS_STEPS : FULL_STEPS;
}

function formatSeconds(milliseconds) {
  return `${(milliseconds / 1000).toFixed(1)}s`;
}

function main() {
  const steps = selectSteps(process.argv.slice(2));
  const started = Date.now();
  for (const step of steps) {
    console.log(`\nverify: ${step}`);
    const stepStarted = Date.now();
    const result = spawnSync(`npm run ${step}`, { stdio: 'inherit', shell: true });
    if (result.status !== 0) {
      console.error(`\nverify: FAILED at "${step}" after ${formatSeconds(Date.now() - started)}`);
      process.exit(result.status ?? 1);
    }
    console.log(`verify: ${step} passed in ${formatSeconds(Date.now() - stepStarted)}`);
  }
  console.log(`\nverify: all ${steps.length} steps passed in ${formatSeconds(Date.now() - started)}`);
}

if (import.meta.main) main();
