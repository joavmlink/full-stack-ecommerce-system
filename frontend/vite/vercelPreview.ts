import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { Plugin } from 'vite';

export type HeaderRule = { pattern: RegExp; headers: [string, string][] };

const WILDCARD = '(.*)';

// Converts a vercel.json "source" into a RegExp. Only literal paths and "(.*)" are
// supported: anything else fails loudly so the preview never drifts from Vercel.
export function sourceToRegExp(source: string): RegExp {
  if (!source.startsWith('/')) throw new Error(`vercel.json source must start with "/": ${source}`);
  const parts = source.split(WILDCARD);
  if (parts.some((part) => /[()[\]{}*+?:\\]/.test(part))) {
    throw new Error(`Unsupported vercel.json source pattern: ${source}`);
  }
  const escaped = parts.map((part) => part.replace(/[.^$|]/g, String.raw`\$&`));
  return new RegExp(`^${escaped.join(WILDCARD)}$`);
}

function isHeaderList(value: unknown): value is { key: string; value: string }[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry: unknown) =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as { key?: unknown }).key === 'string' &&
        typeof (entry as { value?: unknown }).value === 'string',
    )
  );
}

export function readHeaderRules(vercelConfig: unknown): HeaderRule[] {
  const rules = (vercelConfig as { headers?: unknown } | null)?.headers ?? [];
  if (!Array.isArray(rules)) throw new Error('vercel.json "headers" must be an array');
  return rules.map((rule: unknown) => {
    const { source, headers, ...rest } = (rule ?? {}) as { source?: unknown; headers?: unknown };
    const extraKeys = Object.keys(rest);
    if (extraKeys.length > 0) throw new Error(`Unsupported vercel.json header rule keys: ${extraKeys.join(', ')}`);
    if (typeof source !== 'string' || !isHeaderList(headers)) {
      throw new Error('Each vercel.json header rule needs a "source" and a list of { key, value }');
    }
    return { pattern: sourceToRegExp(source), headers: headers.map(({ key, value }) => [key, value]) };
  });
}

// The headers for a path. When several rules set the same header, the later one wins.
export function headersFor(rules: HeaderRule[], pathname: string): [string, string][] {
  const merged = new Map<string, [string, string]>();
  for (const rule of rules) {
    if (!rule.pattern.test(pathname)) continue;
    for (const [key, value] of rule.headers) merged.set(key.toLowerCase(), [key, value]);
  }
  return [...merged.values()];
}

export function vercelPreviewMiddleware(rules: HeaderRule[], distDirectory: string) {
  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    const pathname = new URL(req.url ?? '/', 'http://preview.invalid').pathname;
    for (const [key, value] of headersFor(rules, pathname)) res.setHeader(key, value);
    // Like the vercel.json rewrites: a missing chunk is a 404, never the SPA's index.html.
    if (pathname.startsWith('/assets/') && !existsSync(path.join(distDirectory, pathname))) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Not Found');
      return;
    }
    next();
  };
}

export function vercelPreview(options: { vercelJsonPath: string; distDirectory: string }): Plugin {
  return {
    name: 'vercel-preview',
    configurePreviewServer(server) {
      const rules = readHeaderRules(JSON.parse(readFileSync(options.vercelJsonPath, 'utf8')));
      server.middlewares.use(vercelPreviewMiddleware(rules, options.distDirectory));
    },
  };
}
