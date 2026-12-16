import assert from 'node:assert/strict';
import { ServerResponse, IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { describe, test } from 'node:test';
import { AppError, isTransientDatabaseError, toHttpError, writeErrorResponse } from '../src/errors.js';

function errorWith(fields: Record<string, unknown>, message = 'failure'): Error {
  return Object.assign(new Error(message), fields);
}

describe('toHttpError', () => {
  test('keeps the status, code, message, details and headers of an AppError', () => {
    const error = new AppError(409, 'BRAND_IN_USE', 'The brand is used by products', {
      details: [{ productCount: 2 }],
      headers: { 'Retry-After': '1' },
    });
    assert.deepEqual(toHttpError(error), {
      status: 409,
      code: 'BRAND_IN_USE',
      message: 'The brand is used by products',
      details: [{ productCount: 2 }],
      headers: { 'Retry-After': '1' },
    });
  });

  test('maps body parser errors', () => {
    const cases: [string, number, string][] = [
      ['entity.parse.failed', 400, 'INVALID_JSON'],
      ['entity.too.large', 413, 'PAYLOAD_TOO_LARGE'],
      ['encoding.unsupported', 415, 'UNSUPPORTED_MEDIA_TYPE'],
      ['charset.unsupported', 415, 'UNSUPPORTED_MEDIA_TYPE'],
    ];
    for (const [type, status, code] of cases) {
      const result = toHttpError(errorWith({ type, status }));
      assert.equal(result.status, status, type);
      assert.equal(result.code, code, type);
    }
  });

  test('keeps known client errors and falls back to 400 for other 4xx', () => {
    assert.equal(toHttpError(errorWith({ status: 404 })).code, 'ROUTE_NOT_FOUND');
    assert.equal(toHttpError(errorWith({ status: 405 })).code, 'METHOD_NOT_ALLOWED');
    assert.deepEqual(
      [toHttpError(errorWith({ status: 418 })).status, toHttpError(errorWith({ status: 418 })).code],
      [400, 'BAD_REQUEST'],
    );
  });

  test('maps transient database and network failures to 503 with Retry-After', () => {
    const transient = [
      errorWith({ code: 'ECONNREFUSED' }),
      errorWith({ code: 'ECONNRESET' }),
      errorWith({ code: '08006' }),
      errorWith({ code: '53300' }),
      errorWith({ code: '57P01' }),
      errorWith({ code: '57014' }),
      errorWith({ code: '25P03' }),
      errorWith({ code: '40P01' }),
      new Error('timeout exceeded when trying to connect'),
      new Error('Connection terminated unexpectedly'),
      new Error('Query read timeout'),
    ];
    for (const error of transient) {
      assert.equal(isTransientDatabaseError(error), true, error.message);
      const result = toHttpError(error);
      assert.equal(result.status, 503);
      assert.equal(result.code, 'SERVICE_UNAVAILABLE');
      assert.deepEqual(result.headers, { 'Retry-After': '5' });
    }
  });

  test('answers a generic 500 for anything else, without its message', () => {
    for (const error of [
      new Error('secret internal detail'),
      errorWith({ code: '23505' }, 'duplicate key value'),
      'a string',
      null,
    ]) {
      const result = toHttpError(error);
      assert.equal(result.status, 500);
      assert.equal(result.code, 'INTERNAL_ERROR');
      assert.equal(result.message, 'An unexpected error occurred');
    }
    assert.equal(isTransientDatabaseError('ECONNREFUSED'), false);
  });
});

describe('writeErrorResponse', () => {
  function fakeResponse(): { res: ServerResponse; body: () => string } {
    const res = new ServerResponse(new IncomingMessage(new Socket()));
    let written = '';
    res.end = ((chunk?: unknown) => {
      if (typeof chunk === 'string') written += chunk;
      return res;
    }) as ServerResponse['end'];
    return { res, body: () => written };
  }

  test('writes the single JSON error format with no-store and the request id', () => {
    const { res, body } = fakeResponse();
    writeErrorResponse(res, toHttpError(errorWith({ code: 'ECONNREFUSED' })), 'request-1');
    assert.equal(res.statusCode, 503);
    assert.equal(res.getHeader('Cache-Control'), 'no-store');
    assert.equal(res.getHeader('Content-Type'), 'application/json; charset=utf-8');
    assert.equal(res.getHeader('X-Request-Id'), 'request-1');
    assert.equal(res.getHeader('Retry-After'), '5');
    assert.deepEqual(JSON.parse(body()), {
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'The service is temporarily unavailable',
        details: [],
        requestId: 'request-1',
      },
    });
  });

  test('closes the connection when the headers were already sent', () => {
    const { res } = fakeResponse();
    let destroyed = false;
    Object.defineProperty(res, 'headersSent', { value: true });
    res.destroy = () => {
      destroyed = true;
      return res;
    };
    writeErrorResponse(res, toHttpError(new Error('late failure')), 'request-2');
    assert.equal(destroyed, true);
  });
});
