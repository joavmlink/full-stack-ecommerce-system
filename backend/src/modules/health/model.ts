import type { Pool } from '../../db/pool.js';

// Minimal query used by the readiness check.
export async function pingDatabase(pool: Pool): Promise<void> {
  await pool.query('SELECT 1');
}
