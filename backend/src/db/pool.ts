import pg from 'pg';
import { type Logger, serializeError } from '../logger.js';

export type Pool = pg.Pool;
export type PoolClient = pg.PoolClient;

// Timeouts stay below the 10 s function limit so a slow database still gets a JSON answer.
const CONNECTION_TIMEOUT_MS = 5_000;
const QUERY_TIMEOUT_MS = 8_000;
const IDLE_TIMEOUT_MS = 10_000;

export function createPool(connectionString: string, logger: Logger, options: { max?: number } = {}): Pool {
  const pool = new pg.Pool({
    connectionString,
    max: options.max ?? 3,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
  });
  // An idle client that loses its connection emits 'error' on the pool; without a
  // listener that would crash the process.
  pool.on('error', (error) => logger.error('db_idle_client_error', { error: serializeError(error) }));
  return pool;
}
