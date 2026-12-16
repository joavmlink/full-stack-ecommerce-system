import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CSRF_HEADER, CSRF_HEADER_VALUE, createApiClient, type HttpMethod } from '../../src/shared/api/client';
import { ApiError, INVALID_RESPONSE, NETWORK_ERROR } from '../../src/shared/api/errors';

type Call = { url: string; init: RequestInit };

function fakeServer(respond: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const client = createApiClient((url, init) => {
    calls.push({ url, init });
    return Promise.resolve(respond());
  });
  return { client, calls };
}

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...init.headers },
  });

const headersOf = (call: Call | undefined) => (call?.init.headers ?? {}) as Record<string, string>;

describe('api client requests', () => {
  test('calls the relative /api path with same-origin credentials', async () => {
    const { client, calls } = fakeServer(() => json({ ok: true }));
    assert.deepEqual(await client.request('/health'), { ok: true });
    assert.equal(calls[0]?.url, '/api/health');
    assert.equal(calls[0]?.init.method, 'GET');
    assert.equal(calls[0]?.init.credentials, 'same-origin');
  });

  test('sends the anti-CSRF header on every write and never on reads', async () => {
    const { client, calls } = fakeServer(() => json({}));
    const methods: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
    for (const method of methods) await client.request('/items', { method });
    for (const [index, method] of methods.entries()) {
      const expected = method === 'GET' ? undefined : CSRF_HEADER_VALUE;
      assert.equal(headersOf(calls[index])[CSRF_HEADER], expected, method);
    }
  });

  test('sends JSON bodies with their content type', async () => {
    const { client, calls } = fakeServer(() => json({ id: 1 }, { status: 201 }));
    await client.request('/items', { method: 'POST', body: { name: 'Mug' } });
    assert.equal(headersOf(calls[0])['Content-Type'], 'application/json');
    assert.equal(calls[0]?.init.body, '{"name":"Mug"}');
  });

  test('returns undefined for 204 and the headers with requestWithHeaders', async () => {
    assert.equal(await fakeServer(() => new Response(null, { status: 204 })).client.request('/items/1'), undefined);
    const { client } = fakeServer(() => json([1], { headers: { Link: '</api/items?cursor=2>; rel="next"' } }));
    const { data, headers } = await client.requestWithHeaders<number[]>('/items');
    assert.deepEqual(data, [1]);
    assert.equal(headers.get('link'), '</api/items?cursor=2>; rel="next"');
  });

  test('refuses paths that do not start with "/"', async () => {
    const { client, calls } = fakeServer(() => json({}));
    await assert.rejects(client.request('items'), TypeError);
    assert.equal(calls.length, 0);
  });
});

describe('api client failures', () => {
  test('rejects a 2xx response that is not JSON', async () => {
    const html = fakeServer(
      () => new Response('<html>proxy page</html>', { headers: { 'Content-Type': 'text/html' } }),
    );
    await assert.rejects(html.client.request('/items'), (error: unknown) => {
      return error instanceof ApiError && error.code === INVALID_RESPONSE && error.status === 200;
    });
    const broken = fakeServer(() => new Response('{"items": [', { headers: { 'Content-Type': 'application/json' } }));
    await assert.rejects(broken.client.request('/items'), { code: INVALID_RESPONSE });
  });

  test('turns error responses into ApiError with the server message', async () => {
    const { client } = fakeServer(() =>
      json(
        { error: { code: 'CONFLICT', message: 'Already exists', details: [], requestId: 'req-2' } },
        { status: 409 },
      ),
    );
    await assert.rejects(client.request('/items', { method: 'POST', body: {} }), {
      status: 409,
      code: 'CONFLICT',
      message: 'Already exists',
      requestId: 'req-2',
    });
  });

  test('reports a failed connection as a network error', async () => {
    const client = createApiClient(() => Promise.reject(new TypeError('Failed to fetch')));
    await assert.rejects(client.request('/items'), { status: 0, code: NETWORK_ERROR });
  });

  test('reports a timeout as a network error', async () => {
    const signal = AbortSignal.abort(new DOMException('timed out', 'TimeoutError'));
    const client = createApiClient((_url, init) => Promise.reject((init.signal as AbortSignal).reason as Error));
    await assert.rejects(client.request('/items', { signal }), { code: NETWORK_ERROR });
  });

  test("passes the caller's cancellation through unchanged", async () => {
    const controller = new AbortController();
    controller.abort();
    const client = createApiClient((_url, init) => Promise.reject((init.signal as AbortSignal).reason as Error));
    await assert.rejects(client.request('/items', { signal: controller.signal }), { name: 'AbortError' });
  });
});
