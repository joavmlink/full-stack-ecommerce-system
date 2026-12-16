import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';
import type { Config } from '../src/config.js';
import { startLocalDatabase } from '../src/db/local.js';
import { migrate } from '../src/db/migrate.js';
import { createPool, type Pool } from '../src/db/pool.js';
import { createLogger, type Logger, silentLogger } from '../src/logger.js';

export type LogLine = { level: string; module: string; event: string; [field: string]: unknown };

// A logger that keeps every line, so tests can check what is (and is not) logged.
export function createCaptureLogger(): Logger & { lines: LogLine[]; raw: string[] } {
  const raw: string[] = [];
  const logger = createLogger((line) => raw.push(line));
  // defineProperty keeps `lines` a live getter (Object.assign would copy its value once).
  return Object.defineProperties(logger, {
    raw: { value: raw },
    lines: { get: () => raw.map((line) => JSON.parse(line) as LogLine) },
  }) as Logger & { lines: LogLine[]; raw: string[] };
}

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    appEnv: 'dev',
    port: 0,
    databaseUrl: undefined,
    corsOrigins: ['http://127.0.0.1:5173'],
    readySecret: undefined,
    onVercel: false,
    ...overrides,
  };
}

export type TestDatabase = {
  pool: Pool;
  connectionString: string;
  truncate: () => Promise<void>;
  close: () => Promise<void>;
};

// One embedded Postgres per test file, with the real migrations applied.
export async function startTestDatabase(): Promise<TestDatabase> {
  const local = await startLocalDatabase();
  const pool = createPool(local.connectionString, silentLogger, { max: 1 });
  try {
    await migrate(pool, silentLogger);
  } catch (error) {
    await pool.end();
    await local.stop();
    throw error;
  }
  return {
    pool,
    connectionString: local.connectionString,
    async truncate() {
      const { rows } = await pool.query<{ tablename: string }>(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'",
      );
      if (rows.length === 0) return;
      const tables = rows.map((row) => `"${row.tablename}"`).join(', ');
      await pool.query(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
    },
    async close() {
      try {
        await pool.end();
      } finally {
        await local.stop();
      }
    },
  };
}

export type TestApp = { url: string; close: () => Promise<void> };

// Listens on port 0 (a free port chosen by the OS) and closes every connection on close,
// so keep-alive connections from fetch cannot hang the test file.
export async function startTestApp(app: Express): Promise<TestApp> {
  const server: Server = createHttpServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}

// A "database" that accepts connections and drops them at once. It stays bound for the
// whole test, so the port cannot be taken by something else meanwhile.
export async function startDeadDatabase(): Promise<{ connectionString: string; close: () => Promise<void> }> {
  const server = createTcpServer((socket) => socket.destroy());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    connectionString: `postgresql://app_user:not-a-real-password@127.0.0.1:${port}/app`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
