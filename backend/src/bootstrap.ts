import type { Express } from 'express';
import { createApp } from './app.js';
import { type Config, loadConfig } from './config.js';
import { type LocalDatabase, startLocalDatabase } from './db/local.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import type { Logger } from './logger.js';

export type Bootstrapped = { app: Express; config: Config; close: () => Promise<void> };

// Shared startup for the long-running server: configuration, database and app.
// Without DATABASE_URL (local development only) it starts an in-memory PGlite and
// applies the migrations at startup; deployed environments migrate at build time.
export async function bootstrap(env: NodeJS.ProcessEnv, logger: Logger): Promise<Bootstrapped> {
  const config = loadConfig(env);
  let local: LocalDatabase | undefined;
  if (!config.databaseUrl) local = await startLocalDatabase();
  const connectionString = config.databaseUrl ?? local?.connectionString ?? '';
  const pool = createPool(connectionString, logger.child('db'), { max: local ? 1 : 3 });

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try {
      await pool.end();
    } finally {
      await local?.stop();
    }
  };

  try {
    if (local) await migrate(pool, logger.child('migrate'));
  } catch (error) {
    await close();
    throw error;
  }
  return { app: createApp({ config, pool, logger }), config, close };
}
