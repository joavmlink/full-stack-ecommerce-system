import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Config } from './config.js';
import type { Pool } from './db/pool.js';
import type { Logger } from './logger.js';
import { errorHandler, notFound } from './middlewares/errorHandler.js';
import { createReadLimiter, createWriteLimiter, type LimitSettings } from './middlewares/rateLimit.js';
import { requestId } from './middlewares/requestId.js';
import { requestLog } from './middlewares/requestLog.js';
import { requireJson } from './middlewares/requireJson.js';
import { healthRoutes } from './modules/health/routes.js';

export type RateLimits = { reads: LimitSettings; writes: LimitSettings; cleanupProbability?: number };

export const DEFAULT_RATE_LIMITS: RateLimits = {
  reads: { limit: 300, windowMs: 60_000 },
  writes: { limit: 60, windowMs: 60_000 },
};

export type AppOptions = { config: Config; pool: Pool; logger: Logger; rateLimits?: RateLimits };

// Builds the Express app without listening on a port, so tests, the local server and
// the serverless entry point all reuse it.
export function createApp({ config, pool, logger, rateLimits = DEFAULT_RATE_LIMITS }: AppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  // Only behind Vercel, whose proxy rewrites X-Forwarded-For so it cannot be spoofed.
  app.set('trust proxy', config.onVercel ? 1 : false);

  app.use(requestId);
  app.use(requestLog(logger.child('http')));
  app.use(helmet());
  // Origins that are not allowed get no CORS headers instead of a 403: on Vercel the
  // browser also sends Origin on same-origin requests.
  app.use(
    cors({
      origin: config.corsOrigins,
      methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type', 'X-Requested-With'],
      exposedHeaders: ['Link', 'X-Request-Id', 'RateLimit', 'RateLimit-Policy', 'Retry-After'],
      credentials: true,
      maxAge: 600,
    }),
  );

  // Health checks stay outside the rate limits.
  app.use('/api', healthRoutes(pool, config.readySecret));

  app.use('/api', createReadLimiter(rateLimits.reads));
  app.use(
    '/api',
    createWriteLimiter({
      ...rateLimits.writes,
      pool,
      logger: logger.child('rate-limit'),
      ...(rateLimits.cleanupProbability === undefined ? {} : { cleanupProbability: rateLimits.cleanupProbability }),
    }),
  );
  app.use(requireJson);
  // inflate: false rejects compressed bodies with 415: a small JSON API does not need them.
  app.use(express.json({ limit: '10kb', inflate: false }));

  app.use(notFound);
  app.use(errorHandler(logger.child('http')));
  return app;
}
