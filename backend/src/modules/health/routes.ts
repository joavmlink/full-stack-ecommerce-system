import { Router } from 'express';
import type { Pool } from '../../db/pool.js';
import { methodNotAllowed } from '../../middlewares/errorHandler.js';
import { health, ready } from './controller.js';

export function healthRoutes(pool: Pool, readySecret: string | undefined): Router {
  const router = Router();
  router
    .route('/health')
    .get(health)
    .all(methodNotAllowed(['GET']));
  router
    .route('/ready')
    .get(ready(pool, readySecret))
    .all(methodNotAllowed(['GET']));
  return router;
}
