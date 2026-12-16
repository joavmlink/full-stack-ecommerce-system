// Serverless entry point, re-exported by api/index.js. The default export must be an
// Express app (not a plain function) so express.json applies its own limit and errors.
import { randomUUID } from 'node:crypto';
import express, { type RequestHandler } from 'express';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { serverMisconfigured, writeErrorResponse } from './errors.js';
import { createLogger, serializeError } from './logger.js';
import { health } from './modules/health/controller.js';

// Set here instead of relying on the platform: it enables `trust proxy`. The environment
// itself is decided by APP_ENV, never by NODE_ENV.
process.env.VERCEL = '1';

const logger = createLogger();

function buildApi(): RequestHandler {
  try {
    const config = loadConfig(process.env);
    if (!config.databaseUrl) throw new Error('DATABASE_URL: required outside local development');
    // Created at module level so warm invocations reuse it; it connects lazily on first query.
    const pool = createPool(config.databaseUrl, logger.child('db'));
    return createApp({ config, pool, logger });
  } catch (error) {
    // A missing or invalid configuration answers 503 JSON instead of crashing the function.
    logger.error('server_misconfigured', { error: serializeError(error) });
    return (_req, res) => writeErrorResponse(res, serverMisconfigured(), randomUUID());
  }
}

const app = express();
app.disable('x-powered-by');
// Liveness answers before anything that builds the app or touches the database.
app.get('/api/health', health);
app.use(buildApi());

export default app;
