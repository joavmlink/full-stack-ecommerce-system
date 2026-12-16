import type { Pool, PoolClient } from './pool.js';

export type TransactionLimits = { statementTimeoutMs: number; idleInTransactionTimeoutMs: number };

const DEFAULT_LIMITS: TransactionLimits = { statementTimeoutMs: 5_000, idleInTransactionTimeoutMs: 5_000 };

// Runs `work` inside a transaction. The limits are set with set_config(..., true), the
// parameterized form of SET LOCAL: they end the work inside Postgres and release its
// locks even if the function is cut off (the Neon pooler rejects them as connection
// parameters, and query_timeout only stops waiting on the client side).
export async function withTransaction<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
  limits: TransactionLimits = DEFAULT_LIMITS,
): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT set_config('statement_timeout', $1, true), set_config('idle_in_transaction_session_timeout', $2, true)",
      [`${limits.statementTimeoutMs}ms`, `${limits.idleInTransactionTimeoutMs}ms`],
    );
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {
      broken = true;
    });
    throw error;
  } finally {
    // A client whose rollback failed is in an unknown state: destroy it instead of reusing it.
    client.release(broken);
  }
}
