import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { withTransaction } from '../../src/db/transaction.js';
import { startTestDatabase, type TestDatabase } from '../helpers.js';

let db: TestDatabase;

before(async () => {
  db = await startTestDatabase();
  await db.pool.query('CREATE TABLE transaction_items (id integer PRIMARY KEY)');
});

after(async () => {
  await db.close();
});

beforeEach(async () => {
  await db.truncate();
});

async function count(): Promise<number> {
  const { rows } = await db.pool.query<{ total: number }>('SELECT count(*)::int AS total FROM transaction_items');
  return rows[0]?.total ?? -1;
}

describe('withTransaction', () => {
  test('commits the work when it succeeds', async () => {
    const result = await withTransaction(db.pool, async (client) => {
      await client.query('INSERT INTO transaction_items (id) VALUES (1), (2)');
      return 'done';
    });
    assert.equal(result, 'done');
    assert.equal(await count(), 2);
  });

  test('rolls back every write and rethrows when the work fails', async () => {
    const failure = new Error('stop halfway');
    await assert.rejects(
      withTransaction(db.pool, async (client) => {
        await client.query('INSERT INTO transaction_items (id) VALUES (1)');
        throw failure;
      }),
      failure,
    );
    assert.equal(await count(), 0);
  });

  test('sets the time limits inside the transaction only', async () => {
    const limits = { statementTimeoutMs: 1234, idleInTransactionTimeoutMs: 2345 };
    const inside = await withTransaction(
      db.pool,
      async (client) => {
        const statement = await client.query<{ statement_timeout: string }>('SHOW statement_timeout');
        const idle = await client.query<{ idle_in_transaction_session_timeout: string }>(
          'SHOW idle_in_transaction_session_timeout',
        );
        return [statement.rows[0]?.statement_timeout, idle.rows[0]?.idle_in_transaction_session_timeout];
      },
      limits,
    );
    assert.deepEqual(inside, ['1234ms', '2345ms']);

    const outside = await db.pool.query<{ statement_timeout: string }>('SHOW statement_timeout');
    assert.equal(outside.rows[0]?.statement_timeout, '0');
  });

  // PGlite (single-threaded WASM) accepts these limits but does not enforce them, so the
  // check that Postgres cancels a statement past the limit belongs to the real-Postgres
  // concurrency suite (npm run test:concurrency), not to this file.
});
