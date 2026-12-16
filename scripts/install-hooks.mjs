// Points git at the versioned hooks in .githooks. Runs from `npm install` (prepare)
// and does nothing outside a git checkout or in CI.
import { spawnSync } from 'node:child_process';

const insideRepository = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { stdio: 'ignore' }).status === 0;

if (insideRepository && !process.env.CI) {
  const result = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'inherit' });
  process.exit(result.status ?? 1);
}
