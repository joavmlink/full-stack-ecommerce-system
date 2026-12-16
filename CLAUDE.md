# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

An online store for Argentina (prices in ARS, Mercado Pago in test mode): React frontend, Express API, PostgreSQL, deployed on Vercel and Neon. The README describes the current state of the system, the environment variables and the API. This file holds the working rules and the knowledge that takes several files to piece together.

## Working agreement

- **Language:** answer in the language the user writes in. Everything in the repository is in English: code, UI, error messages, comments, tests, docs and commits. The only exception is legal documents, which exist in both `docs/legal/es/` and `docs/legal/en/`.
- **Plan before code** for anything larger than a small fix, and wait for approval.
- **Commits and pushes:** standing authorization to commit and push to `main` only, one coherent change at a time, after a green `npm run verify`. Never push to `qa` or `production`, never use `--force` or `--no-verify`, never change `core.hooksPath`. Git hooks and a Claude Code hook enforce this.
- **Ask first** before any other irreversible or external action: deleting files or history, creating or deleting cloud resources, changing variables or plans of a service, changing the visibility of the repository.
- **Commit messages** describe behavior, with a summary line and bullets, and keep the `Co-Authored-By` trailer. The author and committer email is always a GitHub noreply address.
- **No environment variable files, ever:** no `.env`, no variant, no sample, not even ignored by git. Do not run `vercel env pull`. Values live in Vercel (as Sensitive) or in the operating system's user variables. `check:secrets` fails if such a file exists.
- **Secrets:** never ask for them in chat and never print their values. Commands that load one use a hidden prompt (`Read-Host -AsSecureString`). Tests generate secrets at runtime or use a password that contains `not-a-real`.
- **Vulnerabilities are fixed, never written down here:** not in docs, comments, test names, commit messages, branches or issues. Report one to the user in chat immediately and fix it before any other work. The fix's commit and test describe the correct behavior ("a customer cannot read another customer's order"), not the attack. If it is unclear whether something is a limitation or a vulnerability, treat it as a vulnerability.
- **Honest reporting:** never say something works without having run it. A flaky test gets a root cause, never a retry or a skip.
- **Commands for the user** are in PowerShell syntax (Windows).
- **Background processes:** stop only the ones you started, by PID. Never kill every `node.exe`.
- **Keep it simple:** a new layer, abstraction or dependency needs a stated security, maintainability or scalability reason.
- **Docs describe the present:** no history, no "how this was built". A change to commands, architecture or rules updates this file and the README in the same commit.

## Verification

`npm run verify` is the gate before every commit and push. It stops at the first failure and runs: typecheck, lint, format check, build, unit and integration tests, e2e against the dev server, e2e against the production build, `check:versions`, `check:release-age`, `check:licenses`, `check:secrets` and `audit`. It needs network access and gitleaks on the PATH.

- **While working:** typecheck plus the tests of the files you touched.
- **Docs-only changes:** `npm run verify:docs` (typecheck and secrets) is enough before the commit. The pre-push hook still runs the full verification.
- **Real bugs:** write the test first and see it fail without the fix.
- **Closing a feature:** also run the backend suite 3 times in a row, the remote e2e suite, and real-concurrency checks on a temporary Neon branch when the feature touches transactions, locks, the schema, payments or sessions. Update `docs/threat-model.md`.

Reviews:

| When                                                                                                 | Review                                                                                     |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Closing a sensitive part (authentication, sessions, authorization, payments, webhooks, transactions) | `/code-review high` on that part                                                           |
| Closing a feature that touches those areas, SQL, dependencies, headers or secret handling            | `/security-review`                                                                         |
| Once, before sharing the project publicly                                                            | `/code-review high` on `backend/src frontend/src`, plus `/security-review` of all the code |

Check each finding against the code and present it as **confirmed** or **recommend no change**, with the reason. Apply nothing until the user approves. Use the `max` and `ultra` levels, and `/simplify`, only when the user asks. `/security-review` compares with `origin/HEAD`, so it needs the remote.

## Commands

Node and npm versions are enforced (`engine-strict`); `.nvmrc` has the exact Node version.

```powershell
npm ci                                  # install from the lockfile; also sets up the git hooks
npm run dev -w backend                  # API on 127.0.0.1:3000, with an in-memory database
npm run dev -w frontend                 # site on 127.0.0.1:5173, proxies /api (second terminal)
npm run verify                          # the full gate
npm run format                          # apply Prettier

npm test                                # scripts, backend and frontend unit tests
npm run test:e2e                        # browser tests against the dev server
npm run test:e2e:prod                   # browser tests against the production build
npm run test:e2e:remote -w frontend     # against a deployed site; needs E2E_BASE_URL
```

A single test:

```powershell
node --test scripts/tests/verify.test.mjs
npm exec -w backend -- tsx --test tests/errors.test.ts
npm exec -w backend -- tsx --test --test-name-pattern "health" tests/app.test.ts
npm exec -w frontend -- tsx --test tests/unit/client.test.ts
npm run test:e2e -w frontend -- shell.spec.ts
npm run test:e2e -w frontend -- shell.spec.ts -g keyboard
```

Playwright needs its browser once per version: `npm exec -w frontend -- playwright install chromium`.

Legal reports, after changing dependencies:

```powershell
npm run check:licenses -- --report=docs/legal/third-party-licenses.md
npm run sbom
```

## Architecture

### One site, one origin

Vercel serves `frontend/dist` as static files and runs the whole API as a single function (`api/index.js`, which re-exports `backend/dist/vercel.js`). The browser only calls relative `/api` URLs, so there is one origin, one session cookie and one Content Security Policy. Locally, the Vite proxy plays that role.

`vercel.json` is the only place that defines the page headers (including the CSP). `frontend/vite/vercelPreview.ts` reads it so that `vite preview`, and therefore `test:e2e:prod`, serves the same headers and the same 404 for a missing asset. It understands only literal paths and `(.*)` in header rules, and fails on anything else instead of ignoring it.

### Backend

- **Two entry points, one app:** `createApp` (`app.ts`) never listens on a port. `index.ts` → `bootstrap.ts` → `server.ts` is the long-running server for local use and tests. `vercel.ts` is the serverless entry.
- **Strict MVC by module:** `modules/<name>/` has `routes.ts`, `controller.ts` (HTTP only) and `model.ts` (SQL only), plus Zod schemas when there is input. Controllers never write SQL.
- **Middleware order in `app.ts` matters:** request id and log → security headers → CORS → health checks → read limiter (in memory) → write limiter (Postgres) → JSON only → body parser → routes → 404 → error handler. Routes that take other bodies (uploads, webhooks) go before `requireJson`, with their own parser and size limit.
- **Errors:** throw `AppError(status, code, message)` for anything expected. `errors.ts` is the only serializer: `{ error: { code, message, details, requestId } }`. Unknown errors become a generic 500 and the details go only to the log. Transient database failures become a 503 with `Retry-After`. Express 5 forwards async rejections, so there is no `asyncHandler`.
- **Logging:** JSON lines, always with `serializeError` for errors. Never log IPs, bodies, headers, tokens or emails.
- **Configuration:** `config.ts` validates `process.env` with Zod and is the source of truth. Empty values count as missing. Messages name the variable, never its value.

### Database

- **Same driver everywhere:** the app always uses `pg`. Without `DATABASE_URL`, `db/local.ts` starts PGlite (Postgres in WASM) behind a socket and applies the migrations. Tests use it too.
- **Migrations:** SQL files in `backend/src/migrations/` named `0001_name.sql`, forward-only. Each runs in its own transaction and is recorded with a checksum, so editing an applied file is an error: add a new one. In the cloud they run during the Vercel build, through `DATABASE_MIGRATION_URL`, a separate role. They run before the new version goes live, so each one must also work with the version still running.
- **Transactions:** always through `withTransaction`, which sets time limits inside Postgres. Database timeouts stay below the function's 10 seconds.

### Environments

`APP_ENV` (`dev`, `qa`, `prod`) is the only thing that identifies the environment; `NODE_ENV` is not used. The app and the migrator refuse to start when `APP_ENV` and the database host do not match (`PROD_DATABASE_HOST`). The public demo deployment uses `APP_ENV=dev` because it only holds demo data; `prod` is reserved for a deployment with real data.

Windows user variables are shared by all projects, so local values are stored with the `ECOM_` prefix and `scripts/run-local.mjs` passes them under their standard names.

### Frontend

- **Every page is a lazy chunk** registered in `app/App.tsx`. Never import a page statically.
- **Failed chunks** (typically after a deploy) follow one path: `preloadRecovery.ts` downloads the file again, then reloads the page at most once every 10 seconds (`reloadGuard.ts`). If that does not help, the Error Boundary shows a retry button. `ErrorBoundary` wraps `Suspense` and is keyed by path, so navigating away clears the error.
- **All HTTP goes through `shared/api/client.ts`.** It adds the `X-Requested-With` header to writes, rejects answers that are not JSON, and turns every failure into an `ApiError` that carries the request id.
- **Folders:** `features/<name>/` for pages, `shared/` for what several features use, `app/` for the shell.

### E2E tests

Every run starts its own servers, on ports separate from development, and never reuses a running one:

| Config                        | API      | Site                | Specs                          |
| ----------------------------- | -------- | ------------------- | ------------------------------ |
| `playwright.config.ts`        | 3101     | 5174 (Vite dev)     | `tests/e2e/*.spec.ts`          |
| `playwright.prod.config.ts`   | 3102     | 4174 (Vite preview) | all, plus `built/` and `prod/` |
| `playwright.remote.config.ts` | deployed | `E2E_BASE_URL`      | all except `prod/`             |

`fixtures.ts` fails any test that produces a console error, a failed request, a 4xx or 5xx answer, or a CSP violation. A test that expects one declares it: `test.use({ allowedProblems: anyOf(/…/) })`. The tests import `test` from `fixtures.ts`, not from Playwright.

## Design decisions for the features to come

- The admin panel is part of the same site, under `/admin`, as lazy chunks. The real protection is role authorization on every `/api/admin` endpoint.
- Money is an integer in centavos plus the currency. The server computes every price and total.
- Guests keep their cart in the browser (product ids and quantities only). It is merged into the server cart at login.
- Stock is reserved when the order is created, for 30 minutes. An expired reservation stops counting by itself, without a cron job.
- Only a verified webhook or the reconciliation job marks an order as paid, never the browser's return from the payment page.
- A brand or category in use cannot be deleted (409). Orders keep a copy of product names and prices.
- Sign-in is delegated to Auth0. The browser only holds an `httpOnly` session cookie.

## Dependency policy

- **14-day rule:** nothing published less than 14 days ago is installed (`min-release-age` in `.npmrc`). `check:release-age` verifies the whole lockfile.
- **Security exception:** when a fix is newer than that, pass `--min-release-age-exclude=<package>` on the command line, never in `.npmrc`. Record the package, version and advisory here, and remove the entry once the version is 14 days old. Current exceptions: none.
- **Exact versions** everywhere, with the lockfile committed.
- **Install scripts** run only for packages approved in `allowScripts` in the root `package.json` (currently `esbuild`). Approval is per version: after an update, run `npm install-scripts approve esbuild`.
- **Licenses:** permissive ones only. The named exceptions live in `scripts/check-licenses.mjs`: `lightningcss` (MPL-2.0) and `caniuse-lite` (CC-BY-4.0), both used only at build time.
- **Update together:** `@electric-sql/pglite` with `pglite-socket`; `react` with `react-dom`; `tailwindcss` with `@tailwindcss/vite`; ESLint with its plugins.
- **Outside npm:** gitleaks 8.30.1, from its official GitHub release with the checksum verified. The same version is pinned in `.github/workflows/ci.yml`. GitHub Actions are pinned by commit hash.
- **Dependabot PRs** are merged only after running the full verification on their latest commit.

## Known traps

- **PGlite accepts `statement_timeout` and `idle_in_transaction_session_timeout` but does not enforce them**, and it has a single session. Timeouts and real concurrency can only be tested against Neon.
- Two process-signal tests are skipped on Windows, which has no POSIX signals. CI runs them on Linux.
- Files loaded by `vite.config.ts` need the `.ts` extension in their imports.
- In Playwright, `test.use` treats an array value as `[value, options]`. That is why `allowedProblems` is a single regular expression.
- The `NO_COLOR` / `FORCE_COLOR` warnings during e2e runs are harmless.
- `check:secrets` flags any long literal assigned to a name such as `secret` or `token`, in tests too. Generate the value instead of adding an exception.
- Stopping a background `npm run dev` on Windows can leave its `node` child alive. Stop the process tree by PID.
