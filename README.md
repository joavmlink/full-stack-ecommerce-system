# E-commerce system

An online store for Argentina: a public catalog, a shopping cart, and payments through Mercado Pago, with an admin panel on the same site. Prices are in Argentine pesos (ARS).

This is a demo / portfolio project. It makes no real sales, uses Mercado Pago in test mode, and must not be given real personal data.

## Status

The foundation is in place: the API with its error handling, rate limits and health checks, the database migrations, the site shell, and the automated verification. The catalog, accounts, admin panel, cart and payments are not implemented yet.

## Stack

| Part     | Technology                                                                     |
| -------- | ------------------------------------------------------------------------------ |
| Frontend | React, Vite, TypeScript, Tailwind CSS, React Router                            |
| Backend  | Node.js, Express, Zod, `pg`                                                    |
| Database | PostgreSQL: Neon in the cloud, PGlite (embedded Postgres) locally and in tests |
| Tests    | Node's test runner and Playwright                                              |
| Hosting  | Vercel: static site plus one function for the API                              |

## Getting started

Requirements:

- the Node.js version in `.nvmrc`, with npm 11.20 or later (below 12);
- [gitleaks](https://github.com/gitleaks/gitleaks) on the PATH, in the version pinned in `.github/workflows/ci.yml`. The git hooks use it to scan for secrets.

Install the dependencies, which also sets up the git hooks, and the browser used by the tests:

```powershell
npm ci
npm exec -w frontend -- playwright install chromium
```

Start the API and the site, each in its own terminal:

```powershell
npm run dev -w backend
npm run dev -w frontend
```

Then open <http://127.0.0.1:5173>. No configuration is needed: without a `DATABASE_URL`, the API starts an in-memory database, which is empty again after each restart.

## Scripts

Run these from the project root.

| Command                                   | What it does                                                                                    |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `npm run verify`                          | Runs the full set of checks in order and stops at the first failure. Required before every push |
| `npm run verify:docs`                     | Short version for documentation changes: types and secrets                                      |
| `npm run typecheck`                       | Checks the types of both workspaces                                                             |
| `npm run lint`                            | Runs ESLint                                                                                     |
| `npm run format` / `npm run format:check` | Applies or checks the Prettier format                                                           |
| `npm run build`                           | Builds the API and the site                                                                     |
| `npm test`                                | Runs the tests of the scripts, the backend and the frontend                                     |
| `npm run test:e2e`                        | Runs the browser tests against the development server                                           |
| `npm run test:e2e:prod`                   | Runs the browser tests against the production build                                             |
| `npm run test:e2e:remote -w frontend`     | Runs the browser tests against a deployed site (`E2E_BASE_URL`)                                 |
| `npm run check:versions`                  | Every dependency has an exact version                                                           |
| `npm run check:release-age`               | Every package was published at least 14 days ago                                                |
| `npm run check:licenses`                  | Every package has an allowed license                                                            |
| `npm run check:secrets`                   | There are no secrets, personal data or environment variable files                               |
| `npm run audit`                           | There are no known vulnerabilities, and package signatures are valid                            |
| `npm run sbom`                            | Writes the software bill of materials to `docs/legal/`                                          |

## Environment variables

The project has no environment variable files of any kind. In the cloud, values live in Vercel. On a development machine, they live in the operating system's user variables with the `ECOM_` prefix (for example `ECOM_DATABASE_URL`), and `npm run dev` passes them to the API under their standard name.

The API validates its variables at startup. If one is missing or invalid, the error gives its name and the expected format, never its value.

### API

| Name                     | Purpose                                                                                                    | Needed in                                  | Format                      | Secret |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------ | --------------------------- | ------ |
| `APP_ENV`                | Identifies the environment                                                                                 | Cloud (locally it is set by `npm run dev`) | `dev`, `qa` or `prod`       | No     |
| `DATABASE_URL`           | Database connection used by the API                                                                        | Cloud; optional locally                    | PostgreSQL URL              | Yes    |
| `DATABASE_MIGRATION_URL` | Connection used only to apply migrations, with its own database role                                       | Cloud, during the build                    | PostgreSQL URL              | Yes    |
| `PROD_DATABASE_HOST`     | Host of the production database. The API refuses to start if the environment and the database do not match | Required when `APP_ENV` is `prod`          | Host name                   | No     |
| `CORS_ORIGINS`           | Other origins allowed to call the API. The site itself does not need it                                    | Optional                                   | Origins separated by commas | No     |
| `READY_SECRET`           | Enables the readiness check for monitoring                                                                 | Optional                                   | At least 32 characters      | Yes    |
| `PORT`                   | Port of the local API                                                                                      | Optional, local                            | 0 to 65535; 3000 by default | No     |

Vercel sets `VERCEL` by itself.

### Development and tests

| Name           | Purpose                                           | Format                      |
| -------------- | ------------------------------------------------- | --------------------------- |
| `BACKEND_PORT` | Port where the development site looks for the API | 1 to 65535; 3000 by default |
| `E2E_BASE_URL` | Deployed site to test with `test:e2e:remote`      | `https://` address          |

Set these two in the terminal session, without the prefix.

## Project structure

```text
api/        Vercel function entry point
backend/    API: src/modules/<name> holds the routes, controller and model of each feature
frontend/   Site: src/features holds the pages, src/shared what they have in common
scripts/    Repository checks used by the hooks and CI
docs/       Threat model and legal reports
```

`CLAUDE.md` explains the architecture in more depth, along with the working rules.

## API

All routes are under `/api` and answer with JSON.

| Route             | Purpose                                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------------------------- |
| `GET /api/health` | The API is running. It does not touch the database                                                       |
| `GET /api/ready`  | The database answers. For monitoring only; needs the `X-Ready-Secret` header, and answers 404 without it |

Every response has an `X-Request-Id` header, which matches the log lines of that request. Errors always have the same format:

```json
{
  "error": {
    "code": "ROUTE_NOT_FOUND",
    "message": "The route does not exist",
    "details": [],
    "requestId": "<uuid>"
  }
}
```

| Status | Code                          | Meaning                                                             |
| ------ | ----------------------------- | ------------------------------------------------------------------- |
| 400    | `INVALID_JSON`, `BAD_REQUEST` | The request is malformed                                            |
| 404    | `ROUTE_NOT_FOUND`             | The route does not exist                                            |
| 405    | `METHOD_NOT_ALLOWED`          | The route does not accept that method; `Allow` lists the valid ones |
| 413    | `PAYLOAD_TOO_LARGE`           | The body is over 10 KB                                              |
| 415    | `UNSUPPORTED_MEDIA_TYPE`      | The body is not plain, uncompressed JSON                            |
| 429    | `RATE_LIMITED`                | Too many requests; `Retry-After` says when to try again             |
| 500    | `INTERNAL_ERROR`              | Unexpected error; the details are only in the log                   |
| 503    | `SERVICE_UNAVAILABLE`         | A temporary failure; try again after `Retry-After`                  |
| 503    | `SERVER_MISCONFIGURED`        | A variable is missing or invalid                                    |

Limits per client address: 300 reads and 60 writes per minute, reported in the standard `RateLimit` and `RateLimit-Policy` headers. The health checks are not limited.

## Database

Migrations are SQL files in `backend/src/migrations/`, applied in order and only once. A migration that has already been applied cannot be edited: add a new one. There is no "down" migration.

| Table               | Contents                                                      |
| ------------------- | ------------------------------------------------------------- |
| `schema_migrations` | Applied migrations with their checksum                        |
| `rate_limits`       | Write request counters, keyed by a hash of the client address |

## Deployment

A push to `main` is verified by the pre-push hook and then deployed by Vercel, which installs the locked dependencies, builds both workspaces and applies the pending migrations. If any step fails, the previous version stays online. GitHub Actions repeats the full verification in a clean environment and runs CodeQL.

The public demo runs with `APP_ENV` set to `dev`, because it only contains demo data.

**Rollback:** restore the previous deployment in Vercel, or revert the commit and push. Migrations are not undone, so each one must also work with the previous version of the code.

## Security

- Strict Content Security Policy and security headers, defined in `vercel.json`.
- Rate limits on reads and writes. Client addresses are stored only as a hash.
- Logs contain no addresses, request bodies, headers or tokens.
- Internal error details never reach the client.
- Secret scanning before every commit and push, and again in CI.
- Exact dependency versions, with a 14-day waiting period and signature checks.

The [threat model](docs/threat-model.md) lists the controls and the tests that cover them. To report a vulnerability, follow [SECURITY.md](SECURITY.md).

## Operation

The API logs one JSON line per event, with the time, level, module and event name. To investigate an error reported by a user, search the logs in Vercel for its request ID, which the site shows in the error message.

## Known limitations

- The interface is only in English, and prices only in ARS.
- The local database is kept in memory, so its data is lost when the API restarts.

## License

Proprietary. See [LICENSE](LICENSE). Third-party components keep their own licenses, listed in [docs/legal](docs/legal/third-party-licenses.md).
