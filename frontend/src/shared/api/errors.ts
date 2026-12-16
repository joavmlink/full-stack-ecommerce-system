// API error types and messages. No import.meta.env here, so Node's tests can import it.

export const NETWORK_ERROR = 'NETWORK_ERROR';
export const INVALID_RESPONSE = 'INVALID_RESPONSE';
export const HTTP_ERROR = 'HTTP_ERROR';

type ApiErrorOptions = { requestId?: string; details?: unknown[]; retryAfterSeconds?: number };

export class ApiError extends Error {
  override name = 'ApiError';
  // 0 when no response arrived (network failure).
  readonly status: number;
  readonly code: string;
  readonly requestId: string | undefined;
  readonly details: unknown[];
  readonly retryAfterSeconds: number | undefined;

  constructor(status: number, code: string, message: string, options: ApiErrorOptions = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = options.requestId;
    this.details = options.details ?? [];
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

type HeaderReader = { get(name: string): string | null };

export function networkError(): ApiError {
  return new ApiError(0, NETWORK_ERROR, 'Could not reach the server. Check your connection and try again.');
}

export function invalidResponse(status: number, headers: HeaderReader): ApiError {
  return new ApiError(status, INVALID_RESPONSE, 'The server sent an unexpected response. Try again in a moment.', {
    requestId: headers.get('x-request-id') ?? undefined,
  });
}

function genericMessage(status: number): string {
  if (status === 429) return 'Too many requests. Wait a moment and try again.';
  if (status >= 500) return 'The server had a problem. Try again in a moment.';
  if (status === 404) return 'The requested resource was not found.';
  return 'The request could not be completed.';
}

function parseRetryAfter(value: string | null): number | undefined {
  return value !== null && /^\d+$/.test(value.trim()) ? Number(value.trim()) : undefined;
}

type ApiErrorBody = { code: string; message: string; details?: unknown; requestId?: unknown };

function readApiErrorBody(bodyText: string): ApiErrorBody | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return undefined;
  }
  const error = (parsed as { error?: unknown } | null)?.error as Partial<ApiErrorBody> | null | undefined;
  if (typeof error?.code !== 'string' || typeof error.message !== 'string') return undefined;
  return error as ApiErrorBody;
}

// Builds the error for a non-2xx response. Bodies that are not the API's JSON format
// (an HTML page from a proxy, plain text, nothing) get a generic message for the status.
export function parseErrorResponse(status: number, bodyText: string, headers: HeaderReader): ApiError {
  const headerRequestId = headers.get('x-request-id') ?? undefined;
  const retryAfterSeconds = parseRetryAfter(headers.get('retry-after'));
  const body = readApiErrorBody(bodyText);
  if (!body) {
    return new ApiError(status, HTTP_ERROR, genericMessage(status), { requestId: headerRequestId, retryAfterSeconds });
  }
  return new ApiError(status, body.code, body.message, {
    requestId: typeof body.requestId === 'string' ? body.requestId : headerRequestId,
    details: Array.isArray(body.details) ? body.details : [],
    retryAfterSeconds,
  });
}

// Only failures that can resolve on their own are retried: network, 429 and 5xx.
export function isRetryable(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.code === INVALID_RESPONSE) return false;
  return error.status === 0 || error.status === 429 || error.status >= 500;
}

// The text a screen shows for an error, with the request ID for support.
export function errorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Try again.';
  return error.requestId ? `${error.message} (Request ID: ${error.requestId})` : error.message;
}
