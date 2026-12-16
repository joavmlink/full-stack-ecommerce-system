// Runs a command with the project's local environment. Windows user variables are shared
// by every project, so local values are stored with the ECOM_ prefix
// (for example ECOM_DATABASE_URL) and passed to the process under the standard name the
// code reads. Non-secret local defaults are set here. Values are never printed.
// Usage: node scripts/run-local.mjs <command> [args...]
import { spawn } from 'node:child_process';

export const PREFIX = 'ECOM_';
export const LOCAL_DEFAULTS = { APP_ENV: 'dev' };

// Priority: a standard name set directly, then its ECOM_ version, then the local default.
export function buildLocalEnv(env, prefix = PREFIX, defaults = LOCAL_DEFAULTS) {
  const result = { ...env };
  for (const [name, value] of Object.entries(env)) {
    if (name.startsWith(prefix) && name.length > prefix.length && result[name.slice(prefix.length)] === undefined) {
      result[name.slice(prefix.length)] = value;
    }
  }
  for (const [name, value] of Object.entries(defaults)) {
    if (result[name] === undefined) result[name] = value;
  }
  return result;
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  if (!command) {
    console.error('usage: node scripts/run-local.mjs <command> [args...]');
    process.exit(2);
  }
  const child = spawn(command, args, { stdio: 'inherit', shell: true, env: buildLocalEnv(process.env) });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}
