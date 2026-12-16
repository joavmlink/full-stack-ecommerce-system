import type { RequestHandler } from 'express';
import type { Logger } from '../logger.js';

// One line per request: method, path without the query string, status, duration and
// request id. No IPs, bodies, headers or tokens.
export function requestLog(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const started = performance.now();
    res.on('finish', () => {
      logger.info('request', {
        requestId: res.locals.requestId,
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status: res.statusCode,
        durationMs: Math.round(performance.now() - started),
      });
    });
    next();
  };
}
