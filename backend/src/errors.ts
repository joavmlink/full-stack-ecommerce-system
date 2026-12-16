import type { ServerResponse } from 'node:http';

export type HttpError = {
  status: number;
  code: string;
  message: string;
  details: unknown[];
  headers: Record<string, string>;
};

// An expected error: its status, code and message are safe to show to the client.
export class AppError extends Error {
  override name = 'AppError';
  readonly status: number;
  readonly code: string;
  readonly details: unknown[];
  readonly headers: Record<string, string>;

  constructor(
    status: number,
    code: string,
    message: string,
    options: { details?: unknown[]; headers?: Record<string, string> } = {},
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = options.details ?? [];
    this.headers = options.headers ?? {};
  }
}

const BODY_PARSER_ERRORS: Record<string, [number, string, string]> = {
  'entity.parse.failed': [400, 'INVALID_JSON', 'The request body is not valid JSON'],
  'entity.too.large': [413, 'PAYLOAD_TOO_LARGE', 'The request body is too large'],
  'encoding.unsupported': [415, 'UNSUPPORTED_MEDIA_TYPE', 'The content encoding is not supported'],
  'charset.unsupported': [415, 'UNSUPPORTED_MEDIA_TYPE', 'The charset is not supported'],
};

const CLIENT_ERROR_CODES: Record<number, [string, string]> = {
  400: ['BAD_REQUEST', 'The request is malformed'],
  404: ['ROUTE_NOT_FOUND', 'The route does not exist'],
  405: ['METHOD_NOT_ALLOWED', 'The method is not allowed on this route'],
  413: ['PAYLOAD_TOO_LARGE', 'The request body is too large'],
  415: ['UNSUPPORTED_MEDIA_TYPE', 'The media type is not supported'],
};

const TRANSIENT_NETWORK_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EPIPE', 'EAI_AGAIN']);
const TRANSIENT_SQLSTATES = new Set(['53300', '57014', '25P03', '40P01']);
const TRANSIENT_MESSAGES = [
  /timeout exceeded when trying to connect/i,
  /connection terminated/i,
  /query read timeout/i,
];

// Database or network failures that resolve on their own: the client can retry.
export function isTransientDatabaseError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string') {
    if (TRANSIENT_NETWORK_CODES.has(code) || TRANSIENT_SQLSTATES.has(code)) return true;
    if (code.startsWith('08') || code.startsWith('57P0')) return true;
  }
  return TRANSIENT_MESSAGES.some((pattern) => pattern.test(error.message));
}

function httpError(status: number, code: string, message: string, headers: Record<string, string> = {}): HttpError {
  return { status, code, message, details: [], headers };
}

export const serviceUnavailable = () =>
  httpError(503, 'SERVICE_UNAVAILABLE', 'The service is temporarily unavailable', { 'Retry-After': '5' });

export const serverMisconfigured = () =>
  httpError(503, 'SERVER_MISCONFIGURED', 'The server is not configured correctly', { 'Retry-After': '60' });

// Errors raised by Express and its body parser for a bad request (4xx).
function fromRequestError(error: unknown): HttpError | undefined {
  const { type, status } = (error ?? {}) as { type?: unknown; status?: unknown };
  const parserError = typeof type === 'string' ? BODY_PARSER_ERRORS[type] : undefined;
  if (parserError) return httpError(...parserError);
  if (typeof status !== 'number' || status < 400 || status >= 500) return undefined;
  const known = CLIENT_ERROR_CODES[status];
  if (known) return httpError(status, ...known);
  return httpError(400, 'BAD_REQUEST', 'The request is malformed');
}

export function toHttpError(error: unknown): HttpError {
  if (error instanceof AppError) {
    return {
      status: error.status,
      code: error.code,
      message: error.message,
      details: error.details,
      headers: error.headers,
    };
  }
  const requestError = fromRequestError(error);
  if (requestError) return requestError;
  if (isTransientDatabaseError(error)) return serviceUnavailable();
  return httpError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
}

// The single error serializer, shared by Express and the serverless entry point.
export function writeErrorResponse(res: ServerResponse, error: HttpError, requestId: string): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.statusCode = error.status;
  for (const [name, value] of Object.entries(error.headers)) res.setHeader(name, value);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Request-Id', requestId);
  const body = { error: { code: error.code, message: error.message, details: error.details, requestId } };
  res.end(JSON.stringify(body));
}
