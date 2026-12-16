import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';

export type RunningServer = { port: number; close: () => Promise<void> };

// Starts the HTTP server. `close()` is idempotent: it stops accepting connections, closes
// idle keep-alive connections and always runs `onClose` (closing the database) in a finally.
export async function startServer(
  app: Express,
  options: { port: number; host?: string; onClose?: () => Promise<void> },
): Promise<RunningServer> {
  const server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host ?? '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  let closing: Promise<void> | undefined;
  const close = () => {
    closing ??= (async () => {
      try {
        await new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
          server.closeIdleConnections();
        });
      } finally {
        await options.onClose?.();
      }
    })();
    return closing;
  };

  return { port: (server.address() as AddressInfo).port, close };
}
