import type { Request, RequestHandler } from 'express';
import { AppError } from '../errors.js';

function hasBody(req: Request): boolean {
  return req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length'] ?? 0) > 0;
}

// The API only accepts JSON bodies. Routes that take other bodies (file uploads,
// webhooks) are mounted before this middleware with their own parser and limit.
export const requireJson: RequestHandler = (req, _res, next) => {
  if (hasBody(req) && !req.is('application/json')) {
    next(new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'The request body must be JSON'));
    return;
  }
  next();
};
