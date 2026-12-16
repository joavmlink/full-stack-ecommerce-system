// Long-running server entry point (local development and process tests).
import { bootstrap } from './bootstrap.js';
import { createLogger, serializeError } from './logger.js';
import { type RunningServer, startServer } from './server.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;
const logger = createLogger().child('server');

let server: RunningServer | undefined;
let startupFinished = false;
let stopRequested = false;

async function start(): Promise<RunningServer> {
  const app = await bootstrap(process.env, logger);
  try {
    return await startServer(app.app, { port: app.config.port, onClose: app.close });
  } catch (error) {
    await app.close();
    throw error;
  }
}

async function shutdown(exitCode: number): Promise<void> {
  setTimeout(() => {
    logger.error('shutdown_timeout', { timeoutMs: SHUTDOWN_TIMEOUT_MS });
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();
  try {
    await server?.close();
    logger.info('server_stopped');
  } catch (error) {
    logger.error('shutdown_failed', { error: serializeError(error) });
    exitCode = 1;
  }
  process.exit(exitCode);
}

function onSignal(signal: NodeJS.Signals): void {
  logger.info('signal_received', { signal });
  if (stopRequested) return;
  stopRequested = true;
  // A signal during startup waits for it to finish; the startup handler then closes
  // what was opened and exits with code 1.
  if (startupFinished) void shutdown(0);
}

process.on('SIGTERM', onSignal);
process.on('SIGINT', onSignal);
process.on('unhandledRejection', (reason) => {
  logger.error('unhandled_rejection', { error: serializeError(reason) });
  if (!stopRequested) {
    stopRequested = true;
    void shutdown(1);
  }
});
logger.info('server_starting');

start().then(
  (running) => {
    server = running;
    startupFinished = true;
    if (stopRequested) {
      void shutdown(1);
      return;
    }
    logger.info('server_listening', { port: running.port });
  },
  (error: unknown) => {
    logger.error('server_start_failed', { error: serializeError(error) });
    process.exit(1);
  },
);
