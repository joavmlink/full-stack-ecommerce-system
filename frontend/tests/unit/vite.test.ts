import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { backendPort, DEFAULT_BACKEND_PORT } from '../../vite/backendPort';
import { headersFor, readHeaderRules, sourceToRegExp, vercelPreviewMiddleware } from '../../vite/vercelPreview';

describe('backendPort', () => {
  test('defaults to 3000 and accepts valid ports', () => {
    assert.equal(backendPort({}), DEFAULT_BACKEND_PORT);
    assert.equal(backendPort({ BACKEND_PORT: '' }), DEFAULT_BACKEND_PORT);
    assert.equal(backendPort({ BACKEND_PORT: '3101' }), 3101);
    assert.equal(backendPort({ BACKEND_PORT: ' 65535 ' }), 65535);
  });

  test('rejects values that are not a valid port', () => {
    for (const value of ['abc', '0', '70000', '3000.5', '-1', '1e3', '123456']) {
      assert.throws(() => backendPort({ BACKEND_PORT: value }), /BACKEND_PORT/, value);
    }
  });
});

describe('sourceToRegExp', () => {
  test('matches literal paths and the (.*) wildcard', () => {
    const assets = sourceToRegExp('/assets/(.*)');
    assert.ok(assets.test('/assets/HomePage-abc.js'));
    assert.ok(!assets.test('/api/assets/x.js'));
    assert.ok(sourceToRegExp('/(.*)').test('/anything/at/all'));
    const literal = sourceToRegExp('/a.js');
    assert.ok(literal.test('/a.js'));
    assert.ok(!literal.test('/abjs'));
    assert.ok(!literal.test('/a.js/more'));
  });

  test('fails loudly on syntax the preview does not support', () => {
    for (const source of ['/products/:id', '/(a|b)', '/assets/*', 'assets/(.*)', '/x{y}']) {
      assert.throws(() => sourceToRegExp(source), Error, source);
    }
  });
});

describe('readHeaderRules and headersFor', () => {
  test('the later rule wins when two set the same header', () => {
    const rules = readHeaderRules({
      headers: [
        {
          source: '/(.*)',
          headers: [
            { key: 'Cache-Control', value: 'no-cache' },
            { key: 'X-Frame-Options', value: 'DENY' },
          ],
        },
        { source: '/assets/(.*)', headers: [{ key: 'cache-control', value: 'public, max-age=31536000, immutable' }] },
      ],
    });
    assert.deepEqual(
      new Map(headersFor(rules, '/assets/x.js')),
      new Map([
        ['cache-control', 'public, max-age=31536000, immutable'],
        ['X-Frame-Options', 'DENY'],
      ]),
    );
    assert.deepEqual(new Map(headersFor(rules, '/')).get('Cache-Control'), 'no-cache');
  });

  test('accepts a config without headers and rejects malformed rules', () => {
    assert.deepEqual(readHeaderRules({}), []);
    assert.throws(() => readHeaderRules({ headers: {} }), /must be an array/);
    assert.throws(() => readHeaderRules({ headers: [{ source: '/(.*)' }] }), /needs a "source"/);
    assert.throws(
      () => readHeaderRules({ headers: [{ source: '/(.*)', headers: [{ key: 'A' }] }] }),
      /needs a "source"/,
    );
    assert.throws(
      () => readHeaderRules({ headers: [{ source: '/(.*)', headers: [], has: [{ type: 'host', value: 'x' }] }] }),
      /Unsupported vercel.json header rule keys: has/,
    );
  });
});

describe('vercelPreviewMiddleware', () => {
  const dist = mkdtempSync(path.join(tmpdir(), 'vercel-preview-'));
  mkdirSync(path.join(dist, 'assets'));
  writeFileSync(path.join(dist, 'assets', 'HomePage-abc.js'), 'export {}');
  after(() => rmSync(dist, { recursive: true, force: true }));

  const rules = readHeaderRules({
    headers: [
      { source: '/(.*)', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }] },
      { source: '/assets/(.*)', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
    ],
  });

  function run(url: string) {
    const headers = new Map<string, string>();
    const result = { status: 200, body: '', passedOn: false, headers };
    const res = {
      set statusCode(value: number) {
        result.status = value;
      },
      setHeader: (key: string, value: string) => void headers.set(key.toLowerCase(), value),
      end: (body: string) => void (result.body = body),
    } as unknown as ServerResponse;
    vercelPreviewMiddleware(rules, dist)({ url } as IncomingMessage, res, () => void (result.passedOn = true));
    return result;
  }

  test('applies the headers and passes existing files and app routes on', () => {
    const asset = run('/assets/HomePage-abc.js');
    assert.equal(asset.passedOn, true);
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    const page = run('/products/5?sort=price');
    assert.equal(page.passedOn, true);
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(page.headers.has('cache-control'), false);
  });

  test('answers 404 for a missing asset, with the asset headers like Vercel', () => {
    const missing = run('/assets/OldPage-gone.js');
    assert.equal(missing.passedOn, false);
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  });
});
