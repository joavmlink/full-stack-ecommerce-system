import { z } from 'zod';

// Environment variables are read only from process.env (there are no env files).
// Empty values count as missing, including numeric ones: z.coerce.number() would turn
// '' into 0, which for PORT means "pick a random port".
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), schema.optional());

const postgresUrl = z.string().refine((value) => /^postgres(ql)?:\/\//.test(value) && URL.canParse(value), {
  message: 'expected a postgres:// or postgresql:// URL',
});

export function normalizeOrigin(value: string): string {
  const url = new URL(value);
  const hasExtras = url.pathname !== '/' || url.search !== '' || url.hash !== '' || url.username || url.password;
  if (!['http:', 'https:'].includes(url.protocol) || hasExtras) {
    throw new Error('an origin has only a scheme, a host and an optional port');
  }
  return url.origin;
}

const origins = z.string().transform((value, context) => {
  const result: string[] = [];
  for (const item of value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)) {
    try {
      result.push(normalizeOrigin(item));
    } catch {
      context.addIssue({ code: 'custom', message: 'expected comma-separated origins such as https://shop.example' });
      return z.NEVER;
    }
  }
  return result;
});

const envSchema = z.object({
  APP_ENV: z.enum(['dev', 'qa', 'prod'], { message: 'expected one of dev, qa, prod' }),
  PORT: optional(z.coerce.number().int().min(0).max(65535)).default(3000),
  DATABASE_URL: optional(postgresUrl),
  PROD_DATABASE_HOST: optional(z.string().regex(/^[A-Za-z0-9.-]+$/, 'expected a host name')),
  CORS_ORIGINS: optional(origins).default([]),
  READY_SECRET: optional(z.string().min(32, 'expected at least 32 characters')),
  VERCEL: optional(z.string()),
});

export type Config = {
  appEnv: 'dev' | 'qa' | 'prod';
  port: number;
  databaseUrl: string | undefined;
  corsOrigins: string[];
  readySecret: string | undefined;
  onVercel: boolean;
};

export class ConfigError extends Error {
  override name = 'ConfigError';
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Invalid configuration: ${problems.join('; ')}`);
    this.problems = problems;
  }
}

function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase();
}

// Refuses to run when the environment and the database do not match: a non-prod
// environment must never point at the production database, and prod must.
export function findEnvironmentMismatch(
  appEnv: Config['appEnv'],
  databaseUrl: string | undefined,
  prodDatabaseHost: string | undefined,
): string | undefined {
  const prodHost = prodDatabaseHost?.toLowerCase();
  if (appEnv === 'prod') {
    if (!prodHost) return 'PROD_DATABASE_HOST: required when APP_ENV is prod';
    if (!databaseUrl || hostOf(databaseUrl) !== prodHost) {
      return 'DATABASE_URL: APP_ENV is prod but the database is not the production database';
    }
    return undefined;
  }
  if (prodHost && databaseUrl && hostOf(databaseUrl) === prodHost) {
    return `DATABASE_URL: APP_ENV is ${appEnv} but the database is the production database`;
  }
  return undefined;
}

// Validates the environment. Error messages name the variable and the expected
// format, never the value.
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`));
  }
  const values = parsed.data;
  const onVercel = values.VERCEL === '1';
  const problems: string[] = [];
  if (onVercel && !values.DATABASE_URL) problems.push('DATABASE_URL: required outside local development');
  const mismatch = findEnvironmentMismatch(values.APP_ENV, values.DATABASE_URL, values.PROD_DATABASE_HOST);
  if (mismatch) problems.push(mismatch);
  if (problems.length > 0) throw new ConfigError(problems);

  return {
    appEnv: values.APP_ENV,
    port: values.PORT,
    databaseUrl: values.DATABASE_URL,
    corsOrigins: values.CORS_ORIGINS,
    readySecret: values.READY_SECRET,
    onVercel,
  };
}
