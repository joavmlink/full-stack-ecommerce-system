import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  ApiError,
  errorMessage,
  HTTP_ERROR,
  INVALID_RESPONSE,
  invalidResponse,
  isRetryable,
  NETWORK_ERROR,
  networkError,
  parseErrorResponse,
} from '../../src/shared/api/errors';

const noHeaders = new Headers();

describe('parseErrorResponse', () => {
  test("reads the API's error format", () => {
    const body = JSON.stringify({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'The price is invalid',
        details: [{ path: 'price' }],
        requestId: 'req-1',
      },
    });
    const error = parseErrorResponse(400, body, new Headers({ 'X-Request-Id': 'req-header' }));
    assert.equal(error.status, 400);
    assert.equal(error.code, 'VALIDATION_FAILED');
    assert.equal(error.message, 'The price is invalid');
    assert.deepEqual(error.details, [{ path: 'price' }]);
    assert.equal(error.requestId, 'req-1');
  });

  test('falls back to the X-Request-Id header and ignores malformed details', () => {
    const body = JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Missing', details: 'oops' } });
    const error = parseErrorResponse(404, body, new Headers({ 'X-Request-Id': 'req-header' }));
    assert.equal(error.requestId, 'req-header');
    assert.deepEqual(error.details, []);
  });

  test('tolerates bodies that are not the API format', () => {
    const cases: [number, string, string][] = [
      [502, '<html><body>Bad gateway</body></html>', 'The server had a problem. Try again in a moment.'],
      [429, 'Too Many Requests', 'Too many requests. Wait a moment and try again.'],
      [404, '', 'The requested resource was not found.'],
      [400, '{"message":"no error wrapper"}', 'The request could not be completed.'],
      [500, 'null', 'The server had a problem. Try again in a moment.'],
      [400, '{"error":{"code":5,"message":"wrong types"}}', 'The request could not be completed.'],
    ];
    for (const [status, body, message] of cases) {
      const error = parseErrorResponse(status, body, noHeaders);
      assert.equal(error.code, HTTP_ERROR, body);
      assert.equal(error.status, status);
      assert.equal(error.message, message, body);
    }
  });

  test('reads Retry-After only when it is a number of seconds', () => {
    assert.equal(parseErrorResponse(503, '', new Headers({ 'Retry-After': '5' })).retryAfterSeconds, 5);
    assert.equal(
      parseErrorResponse(503, '', new Headers({ 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' })).retryAfterSeconds,
      undefined,
    );
    assert.equal(parseErrorResponse(503, '', noHeaders).retryAfterSeconds, undefined);
  });
});

describe('isRetryable', () => {
  test('retries only network failures, 429 and 5xx', () => {
    const table: [ApiError, boolean][] = [
      [networkError(), true],
      [new ApiError(429, 'RATE_LIMITED', 'slow down'), true],
      [new ApiError(500, 'INTERNAL_ERROR', 'boom'), true],
      [new ApiError(503, 'SERVICE_UNAVAILABLE', 'later'), true],
      [new ApiError(400, 'BAD_REQUEST', 'no'), false],
      [new ApiError(401, 'UNAUTHENTICATED', 'no'), false],
      [new ApiError(404, 'NOT_FOUND', 'no'), false],
      [new ApiError(409, 'CONFLICT', 'no'), false],
      [new ApiError(422, 'UNPROCESSABLE', 'no'), false],
      [invalidResponse(200, noHeaders), false],
    ];
    for (const [error, expected] of table) assert.equal(isRetryable(error), expected, `${error.status} ${error.code}`);
  });

  test('never retries errors that are not ApiError', () => {
    assert.equal(isRetryable(new Error('bug')), false);
    assert.equal(isRetryable(new DOMException('cancelled', 'AbortError')), false);
  });
});

describe('errorMessage', () => {
  test('adds the request ID for support', () => {
    assert.equal(
      errorMessage(new ApiError(500, 'INTERNAL_ERROR', 'Failed', { requestId: 'req-9' })),
      'Failed (Request ID: req-9)',
    );
    assert.equal(errorMessage(networkError()), 'Could not reach the server. Check your connection and try again.');
    assert.equal(networkError().code, NETWORK_ERROR);
  });

  test('uses a generic text for unexpected errors and reads the header for invalid responses', () => {
    assert.equal(errorMessage(new Error('internal detail')), 'Something went wrong. Try again.');
    const invalid = invalidResponse(200, new Headers({ 'X-Request-Id': 'req-7' }));
    assert.equal(invalid.code, INVALID_RESPONSE);
    assert.match(errorMessage(invalid), /\(Request ID: req-7\)$/);
  });
});
