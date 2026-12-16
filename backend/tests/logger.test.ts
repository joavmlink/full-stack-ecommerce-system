import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createLogger, serializeError, silentLogger } from '../src/logger.js';

describe('createLogger', () => {
  test('writes one JSON line with time, level, module, event and fields', () => {
    const lines: string[] = [];
    const logger = createLogger((line) => lines.push(line));
    logger.info('server_listening', { port: 3000 });
    logger.child('db').error('db_idle_client_error', { attempt: 2 });

    const [first, second] = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    assert.equal(lines.length, 2);
    assert.match(String(first?.time), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.deepEqual(
      { ...first, time: undefined },
      {
        time: undefined,
        level: 'info',
        module: 'app',
        event: 'server_listening',
        port: 3000,
      },
    );
    assert.equal(second?.level, 'error');
    assert.equal(second?.module, 'db');
    assert.equal(second?.attempt, 2);
  });

  test('silentLogger writes nothing, also from its children', () => {
    silentLogger.info('ignored');
    silentLogger.child('x').error('ignored');
    assert.equal(silentLogger.child('x'), silentLogger);
  });
});

describe('serializeError', () => {
  test('keeps the name, message, stack and code of an error', () => {
    const error = Object.assign(new TypeError('bad input'), { code: 'E_BAD' });
    const serialized = serializeError(error);
    assert.equal(serialized.name, 'TypeError');
    assert.equal(serialized.message, 'bad input');
    assert.equal(serialized.code, 'E_BAD');
    assert.match(serialized.stack ?? '', /TypeError: bad input/);
  });

  test('omits a code that is not a string and handles values that are not errors', () => {
    assert.equal('code' in serializeError(Object.assign(new Error('x'), { code: 42 })), false);
    assert.deepEqual(serializeError('plain text'), { name: 'NonError', message: 'plain text' });
    assert.deepEqual(serializeError(undefined), { name: 'NonError', message: 'undefined' });
  });
});
