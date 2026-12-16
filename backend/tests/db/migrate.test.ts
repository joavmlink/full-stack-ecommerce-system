import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { migrate, MigrationError } from '../../src/db/migrate.js';
import { silentLogger } from '../../src/logger.js';
import { startTestDatabase, type TestDatabase } from '../helpers.js';

let db: TestDatabase;
let directory: string;

before(async () => {
  db = await startTestDatabase();
});

after(async () => {
  await db.close();
});

describe('migrate', () => {
  // Each test gets its own folder of fake migrations, removed afterwards, and starts
  // from a database that only has the project's own migrations.
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'migrations-'));
    await db.pool.query('DROP TABLE IF EXISTS items, other_items');
    await db.pool.query("DELETE FROM schema_migrations WHERE name NOT LIKE '0001_create_rate_limits%'");
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function writeMigration(name: string, sql: string): Promise<void> {
    await writeFile(join(directory, name), sql);
  }

  async function appliedNames(): Promise<string[]> {
    const { rows } = await db.pool.query<{ name: string }>('SELECT name FROM schema_migrations ORDER BY name');
    return rows.map((row) => row.name).filter((name) => !name.startsWith('0001_create_rate_limits'));
  }

  test('applies pending migrations once and is idempotent', async () => {
    await writeMigration('0001_items.sql', 'CREATE TABLE items (id integer PRIMARY KEY);');
    await writeMigration('0002_other.sql', 'CREATE TABLE other_items (id integer PRIMARY KEY);');
    assert.deepEqual(await migrate(db.pool, silentLogger, directory), ['0001_items.sql', '0002_other.sql']);
    assert.deepEqual(await migrate(db.pool, silentLogger, directory), []);
    assert.deepEqual(await appliedNames(), ['0001_items.sql', '0002_other.sql']);
  });

  test('refuses an applied migration that changed', async () => {
    await writeMigration('0001_items.sql', 'CREATE TABLE items (id integer PRIMARY KEY);');
    await migrate(db.pool, silentLogger, directory);
    await writeMigration('0001_items.sql', 'CREATE TABLE items (id bigint PRIMARY KEY);');
    await assert.rejects(migrate(db.pool, silentLogger, directory), MigrationError);
  });

  test('a migration that changes a table keeps its existing rows', async () => {
    await writeMigration('0001_items.sql', 'CREATE TABLE items (id integer PRIMARY KEY);');
    await migrate(db.pool, silentLogger, directory);
    await db.pool.query('INSERT INTO items (id) VALUES (1), (2)');
    await writeMigration('0002_add_name.sql', "ALTER TABLE items ADD COLUMN name text NOT NULL DEFAULT 'unnamed';");
    await migrate(db.pool, silentLogger, directory);
    const { rows } = await db.pool.query<{ id: number; name: string }>('SELECT id, name FROM items ORDER BY id');
    assert.deepEqual(rows, [
      { id: 1, name: 'unnamed' },
      { id: 2, name: 'unnamed' },
    ]);
  });

  test('a failing migration is rolled back and not recorded', async () => {
    await writeMigration('0001_items.sql', 'CREATE TABLE items (id integer PRIMARY KEY);');
    await writeMigration('0002_broken.sql', 'CREATE TABLE other_items (id integer); SELECT * FROM missing_table;');
    await assert.rejects(migrate(db.pool, silentLogger, directory));
    assert.deepEqual(await appliedNames(), ['0001_items.sql']);
    const { rows } = await db.pool.query<{ name: string | null }>("SELECT to_regclass('other_items')::text AS name");
    assert.equal(rows[0]?.name, null);
  });

  test('rejects file names that do not follow 0001_name.sql', async () => {
    await writeMigration('2_items.sql', 'SELECT 1;');
    await assert.rejects(migrate(db.pool, silentLogger, directory), /0001_name\.sql: 2_items\.sql/);
  });

  test('Windows and Unix line endings give the same checksum', async () => {
    await writeMigration('0001_items.sql', 'CREATE TABLE items (\n  id integer PRIMARY KEY\n);\n');
    await migrate(db.pool, silentLogger, directory);
    await writeMigration('0001_items.sql', 'CREATE TABLE items (\r\n  id integer PRIMARY KEY\r\n);\r\n');
    assert.deepEqual(await migrate(db.pool, silentLogger, directory), []);
  });
});

describe('project migrations', () => {
  test('create the rate limit table with its constraint', async () => {
    const { rows } = await db.pool.query<{ conname: string }>(
      "SELECT conname FROM pg_constraint WHERE conrelid = 'rate_limits'::regclass AND contype = 'c'",
    );
    assert.deepEqual(
      rows.map((row) => row.conname),
      ['rate_limits_hits_positive'],
    );
    await assert.rejects(db.pool.query("INSERT INTO rate_limits (key, hits, reset_at) VALUES ('k', 0, now())"), {
      code: '23514',
    });
  });
});
