import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Logger } from '../logger.js';
import type { Pool, PoolClient } from './pool.js';

// Resolves to backend/src/migrations from both src/db and dist/db.
export const MIGRATIONS_DIRECTORY = fileURLToPath(new URL('../../src/migrations/', import.meta.url));

// Constant key for pg_advisory_lock, so only one migrator runs at a time.
const MIGRATION_LOCK_KEY = 727431001;
const MIGRATION_FILE = /^\d{4}_[a-z0-9_]+\.sql$/;

export class MigrationError extends Error {
  override name = 'MigrationError';
}

type Migration = { name: string; sql: string; checksum: string };

async function readMigrations(directory: string): Promise<Migration[]> {
  const names = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort();
  const invalid = names.find((name) => !MIGRATION_FILE.test(name));
  if (invalid) throw new MigrationError(`Migration file name must look like 0001_name.sql: ${invalid}`);
  return Promise.all(
    names.map(async (name) => {
      const sql = (await readFile(join(directory, name), 'utf8')).replace(/\r\n/g, '\n');
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
    }),
  );
}

// Runs one migration and records it, all in one transaction: either both happen or neither.
async function applyMigration(client: PoolClient, migration: Migration): Promise<void> {
  try {
    await client.query('BEGIN');
    await client.query(migration.sql);
    await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [
      migration.name,
      migration.checksum,
    ]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

// Applies pending migrations in order, one transaction each. Forward-only: an applied
// migration that changed on disk is an error (fix it with a new migration instead).
export async function migrate(pool: Pool, logger: Logger, directory = MIGRATIONS_DIRECTORY): Promise<string[]> {
  const migrations = await readMigrations(directory);
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    try {
      await client.query(
        'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())',
      );
      const { rows } = await client.query<{ name: string; checksum: string }>(
        'SELECT name, checksum FROM schema_migrations',
      );
      const known = new Map(rows.map((row) => [row.name, row.checksum]));
      for (const migration of migrations) {
        const checksum = known.get(migration.name);
        if (checksum !== undefined) {
          if (checksum !== migration.checksum) throw new MigrationError(`Applied migration changed: ${migration.name}`);
          continue;
        }
        await applyMigration(client, migration);
        applied.push(migration.name);
        logger.info('migration_applied', { migration: migration.name });
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
    }
  } finally {
    client.release();
  }
  return applied;
}
