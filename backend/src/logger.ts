// Minimal JSON logger: one line per event, with the module name on every line.
// Never log IPs, request bodies, headers, tokens or emails.
export type LogFields = Record<string, unknown>;

export type Logger = {
  info(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  child(module: string): Logger;
};

export type SerializedError = { name: string; message: string; stack?: string; code?: string };

// The single helper used to log any error: name, message, stack and code if present.
export function serializeError(error: unknown): SerializedError {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return {
      name: error.name,
      message: error.message,
      ...(error.stack ? { stack: error.stack } : {}),
      ...(typeof code === 'string' ? { code } : {}),
    };
  }
  return { name: 'NonError', message: String(error) };
}

type Write = (line: string) => void;

export function createLogger(write: Write = (line) => process.stdout.write(`${line}\n`), module = 'app'): Logger {
  const emit = (level: 'info' | 'error', event: string, fields: LogFields = {}) => {
    write(JSON.stringify({ time: new Date().toISOString(), level, module, event, ...fields }));
  };
  return {
    info: (event, fields) => emit('info', event, fields),
    error: (event, fields) => emit('error', event, fields),
    child: (childModule) => createLogger(write, childModule),
  };
}

export const silentLogger: Logger = {
  info: () => {},
  error: () => {},
  child: () => silentLogger,
};
