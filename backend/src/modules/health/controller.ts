import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Pool } from '../../db/pool.js';
import { AppError } from '../../errors.js';
import { pingDatabase } from './model.js';

// Liveness: never touches the database, so it neither wakes it up nor fails when it is down.
export const health: RequestHandler = (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ status: 'ok' });
};

function sameSecret(given: string, expected: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

// Readiness: for monitoring only, behind a secret header. Without the right secret it
// answers 404, as if the route did not exist.
export function ready(pool: Pool, readySecret: string | undefined): RequestHandler {
  return async (req, res) => {
    const given = req.get('X-Ready-Secret');
    if (!readySecret || !given || !sameSecret(given, readySecret)) {
      throw new AppError(404, 'ROUTE_NOT_FOUND', 'The route does not exist');
    }
    await pingDatabase(pool);
    res.set('Cache-Control', 'no-store').json({ status: 'ready' });
  };
}
