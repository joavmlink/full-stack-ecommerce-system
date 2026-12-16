// Deploy-time migration command (`npm run migrate -w backend`). Never runs inside a request.
// Reads DATABASE_MIGRATION_URL (the migration role) and applies the same APP_ENV guard
// as the app: it refuses to run when the environment and the database do not match.
import { z } from 'zod';
import { findEnvironmentMismatch } from '../config.js';
import { createLogger, serializeError } from '../logger.js';
import { migrate } from './migrate.js';
import { createPool } from './pool.js';

const schema = z.object({
  APP_ENV: z.enum(['dev', 'qa', 'prod']),
  DATABASE_MIGRATION_URL: z.string().regex(/^postgres(ql)?:\/\//),
  PROD_DATABASE_HOST: z.string().optional(),
});

const logger = createLogger().child('migrate');

async function main(): Promise<void> {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))];
    throw new Error(`Missing or invalid variables: ${names.join(', ')}`);
  }
  const { APP_ENV, DATABASE_MIGRATION_URL, PROD_DATABASE_HOST } = parsed.data;
  const mismatch = findEnvironmentMismatch(APP_ENV, DATABASE_MIGRATION_URL, PROD_DATABASE_HOST || undefined);
  if (mismatch) throw new Error(mismatch.replace('DATABASE_URL', 'DATABASE_MIGRATION_URL'));

  logger.info('migration_started', { appEnv: APP_ENV, host: new URL(DATABASE_MIGRATION_URL).hostname });
  const pool = createPool(DATABASE_MIGRATION_URL, logger, { max: 1 });
  try {
    const applied = await migrate(pool, logger);
    logger.info('migration_finished', { applied: applied.length });
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  logger.error('migration_failed', { error: serializeError(error) });
  process.exitCode = 1;
});
