import { invalidResponse, networkError, parseErrorResponse } from './errors';

// Always relative: Vite's proxy forwards it locally, and on Vercel it is the same origin.
export const API_BASE = '/api';
// Every write carries this header; the backend rejects writes without it (CSRF defense).
export const CSRF_HEADER = 'X-Requested-With';
export const CSRF_HEADER_VALUE = 'fetch';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type RequestOptions = { method?: HttpMethod; body?: unknown; signal?: AbortSignal };
export type ApiResponse<T> = { data: T; headers: Headers };
export type FetchFunction = (input: string, init: RequestInit) => Promise<Response>;

const JSON_CONTENT_TYPE = /^application\/(?:[\w.-]+\+)?json\s*(?:;|$)/i;

// A cancellation by the caller passes through unchanged so screens can ignore it; a
// timeout is reported as a network failure, which can be retried.
function cancelledByCaller(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true && (signal.reason as { name?: unknown } | undefined)?.name !== 'TimeoutError';
}

function buildInit(options: RequestOptions): RequestInit {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method !== 'GET') headers[CSRF_HEADER] = CSRF_HEADER_VALUE;
  const init: RequestInit = { method, headers, credentials: 'same-origin' };
  if (options.signal) init.signal = options.signal;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  return init;
}

export function createApiClient(fetchFunction: FetchFunction) {
  async function receive(path: string, options: RequestOptions): Promise<{ response: Response; text: string }> {
    if (!path.startsWith('/')) throw new TypeError(`API paths start with "/": ${path}`);
    try {
      const response = await fetchFunction(`${API_BASE}${path}`, buildInit(options));
      return { response, text: await response.text() };
    } catch (error) {
      if (cancelledByCaller(options.signal)) throw error;
      throw networkError();
    }
  }

  // The variant that also returns the headers (for example Link, for pagination).
  async function requestWithHeaders<T>(path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
    const { response, text } = await receive(path, options);
    if (!response.ok) throw parseErrorResponse(response.status, text, response.headers);
    if (response.status === 204) return { data: undefined as T, headers: response.headers };
    // A 2xx that is not JSON (an HTML page from a proxy, for example) is not a success.
    if (!JSON_CONTENT_TYPE.test(response.headers.get('content-type') ?? '')) {
      throw invalidResponse(response.status, response.headers);
    }
    try {
      return { data: JSON.parse(text) as T, headers: response.headers };
    } catch {
      throw invalidResponse(response.status, response.headers);
    }
  }

  async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    return (await requestWithHeaders<T>(path, options)).data;
  }

  return { request, requestWithHeaders };
}

export type ApiClient = ReturnType<typeof createApiClient>;

export const api: ApiClient = createApiClient((input, init) => fetch(input, init));
