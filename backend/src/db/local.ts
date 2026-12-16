// Local and test Postgres: PGlite (Postgres compiled to WASM) exposed over TCP with
// pglite-socket, so the app always talks to the database through the same `pg` driver.
// Imported dynamically so the deployed function never loads PGlite.
export type LocalDatabase = { connectionString: string; stop(): Promise<void> };

export async function startLocalDatabase(options: { dataDir?: string } = {}): Promise<LocalDatabase> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket');
  const db = await PGlite.create(options.dataDir);
  // Port 0 lets the OS pick a free port, read back after listening (no race with other
  // processes). PGlite has a single session: the app pool uses one connection and the
  // server accepts two, so a connection discarded after an error can be replaced.
  const server = new PGLiteSocketServer({ db, host: '127.0.0.1', port: 0, maxConnections: 2 });
  try {
    await server.start();
  } catch (error) {
    await db.close();
    throw error;
  }
  const port = server.getServerConn().split(':').at(-1);
  let stopped = false;
  return {
    connectionString: `postgresql://postgres@127.0.0.1:${port}/postgres`,
    async stop() {
      if (stopped) return;
      stopped = true;
      try {
        await server.stop();
      } finally {
        await db.close();
      }
    },
  };
}
