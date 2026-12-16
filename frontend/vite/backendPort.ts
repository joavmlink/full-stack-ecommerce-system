export const DEFAULT_BACKEND_PORT = 3000;

// The port Vite forwards /api to. It comes from a process variable (never a file) so
// the e2e tests can run their own backend on a dedicated port.
export function backendPort(env: Record<string, string | undefined>): number {
  const raw = env.BACKEND_PORT?.trim();
  if (!raw) return DEFAULT_BACKEND_PORT;
  const port = /^\d{1,5}$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('BACKEND_PORT must be an integer between 1 and 65535');
  }
  return port;
}
