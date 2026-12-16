import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError, toHttpError, writeErrorResponse } from '../errors.js';
import { type Logger, serializeError } from '../logger.js';

export const notFound: RequestHandler = (_req, _res, next) => {
  next(new AppError(404, 'ROUTE_NOT_FOUND', 'The route does not exist'));
};

// For `router.route(path).get(...).all(methodNotAllowed(['GET']))`. GET implies HEAD.
export function methodNotAllowed(methods: string[]): RequestHandler {
  const allowed = methods.includes('GET') && !methods.includes('HEAD') ? [...methods, 'HEAD'] : methods;
  return (_req, _res, next) => {
    next(
      new AppError(405, 'METHOD_NOT_ALLOWED', 'The method is not allowed on this route', {
        headers: { Allow: allowed.join(', ') },
      }),
    );
  };
}

// Central error handler: 5xx details go only to the log, with the stack.
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, req, res, _next) => {
    const httpError = toHttpError(error);
    if (httpError.status >= 500) {
      logger.error('request_failed', {
        requestId: res.locals.requestId,
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status: httpError.status,
        error: serializeError(error),
      });
    }
    writeErrorResponse(res, httpError, res.locals.requestId);
  };
}
