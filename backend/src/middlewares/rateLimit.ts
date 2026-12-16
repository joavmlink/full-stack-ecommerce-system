import { createHash } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { type IncrementResponse, ipKeyGenerator, type Options, rateLimit, type Store } from 'express-rate-limit';
import type { Pool } from '../db/pool.js';
import { AppError } from '../errors.js';
import { type Logger, serializeError } from '../logger.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// SHA-256 of the client address, with IPv6 grouped by subnet: raw IPs are never stored.
export function clientKey(req: Request): string {
  return createHash('sha256')
    .update(ipKeyGenerator(req.ip ?? 'unknown'))
    .digest('hex');
}

const tooManyRequests: Options['handler'] = (_req, _res, next) => {
  next(new AppError(429, 'RATE_LIMITED', 'Too many requests, try again later'));
};

// Fixed-window counters in Postgres, shared by every instance of the function.
export class PostgresStore implements Store {
  readonly localKeys = false;
  readonly prefix: string;
  private windowMs = 60_000;
  private readonly pool: Pool;
  private readonly logger: Logger;
  private readonly cleanupProbability: number;

  constructor(pool: Pool, logger: Logger, options: { prefix: string; cleanupProbability?: number }) {
    this.pool = pool;
    this.logger = logger;
    this.prefix = options.prefix;
    this.cleanupProbability = options.cleanupProbability ?? 0.01;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  async increment(key: string): Promise<IncrementResponse> {
    const { rows } = await this.pool.query<{ hits: number; reset_at: Date }>(
      `INSERT INTO rate_limits (key, hits, reset_at)
       VALUES ($1, 1, now() + make_interval(secs => $2::double precision / 1000))
       ON CONFLICT (key) DO UPDATE SET
         hits = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.hits + 1 END,
         reset_at = CASE WHEN rate_limits.reset_at <= now() THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
       RETURNING hits, reset_at`,
      [`${this.prefix}:${key}`, this.windowMs],
    );
    this.maybeCleanUp();
    const row = rows[0];
    if (!row) throw new Error('rate limit upsert returned no row');
    return { totalHits: row.hits, resetTime: row.reset_at };
  }

  async decrement(key: string): Promise<void> {
    await this.pool.query('UPDATE rate_limits SET hits = hits - 1 WHERE key = $1 AND hits > 1', [
      `${this.prefix}:${key}`,
    ]);
  }

  async resetKey(key: string): Promise<void> {
    await this.pool.query('DELETE FROM rate_limits WHERE key = $1', [`${this.prefix}:${key}`]);
  }

  // Deletes expired rows now and then, in the background: the request never waits for it.
  private maybeCleanUp(): void {
    if (Math.random() >= this.cleanupProbability) return;
    this.pool.query('DELETE FROM rate_limits WHERE reset_at < now()').catch((error: unknown) => {
      this.logger.error('rate_limit_cleanup_failed', { error: serializeError(error) });
    });
  }
}

export type LimitSettings = { limit: number; windowMs: number };

// Reads: in-memory counter per instance, placed before anything that touches the database.
export function createReadLimiter(settings: LimitSettings): RequestHandler {
  return rateLimit({
    ...settings,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: clientKey,
    handler: tooManyRequests,
    skip: (req) => !READ_METHODS.has(req.method),
  });
}

// Writes: counter in Postgres, shared between instances.
export function createWriteLimiter(
  settings: LimitSettings & { pool: Pool; logger: Logger; prefix?: string; cleanupProbability?: number },
): RequestHandler {
  const { pool, logger, prefix = 'writes', cleanupProbability, ...limits } = settings;
  const storeOptions = cleanupProbability === undefined ? { prefix } : { prefix, cleanupProbability };
  return rateLimit({
    ...limits,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: clientKey,
    handler: tooManyRequests,
    store: new PostgresStore(pool, logger, storeOptions),
    skip: (req) => READ_METHODS.has(req.method),
  });
}
