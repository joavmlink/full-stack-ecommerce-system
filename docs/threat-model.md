# Threat model

What the system protects, from whom, and which control and test cover each case. It is updated with every feature that handles accounts, permissions, money, files or personal data.

## Assets

| Asset                          | Why it matters                                  |
| ------------------------------ | ----------------------------------------------- |
| Customer accounts and sessions | They give access to orders and delivery details |
| Orders and payment status      | They represent money and goods                  |
| Catalog, prices and stock      | They decide what is sold and for how much       |
| Personal data                  | Email, delivery name, phone and address         |
| Secrets                        | Database, sign-in and payment credentials       |
| Source code and dependencies   | They become the running system                  |

Card data is never an asset of this system: customers enter it on Mercado Pago's own pages.

## Actors

- **Visitor:** browses without signing in.
- **Customer:** signed in; may only reach their own cart and orders.
- **Demo accounts:** shared, public credentials with reduced permissions.
- **Administrator:** manages the catalog, orders and settings.
- **External attacker:** any of the above acting in bad faith, or an automated script.
- **External services:** Mercado Pago, Auth0, Vercel and Neon.

## Trust boundaries

1. **Browser → API.** Everything the browser sends is untrusted, including prices, roles and ids.
2. **External service → API.** A notification is untrusted until its signature and its content are verified.
3. **API → database.** The API uses a role with limited permissions. Migrations use a different one.
4. **Package registry → build.** Dependencies are untrusted until they pass the version, age, license and signature checks.
5. **Developer machine → repository.** The git hooks and CI check every commit.

## Controls in place

Backend tests are in `backend/tests/`, frontend tests in `frontend/tests/` and script tests in `scripts/tests/`.

| Threat (STRIDE)        | Control                                                                                                                     | Code                                          | Test                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------------------- |
| Denial of service      | Rate limits on reads and writes, with write counters shared between instances                                               | `middlewares/rateLimit.ts`                    | `middlewares/rateLimit.test.ts`                                                    |
| Denial of service      | 10 KB body limit; compressed bodies are rejected                                                                            | `app.ts`                                      | `app.test.ts`                                                                      |
| Denial of service      | Time limits on connections, queries and transactions                                                                        | `db/pool.ts`, `db/transaction.ts`             | `db/transaction.test.ts`, `vercel.test.ts`                                         |
| Spoofing               | The client address is read from the proxy header only behind Vercel                                                         | `app.ts`                                      | `middlewares/rateLimit.test.ts`                                                    |
| Spoofing               | The readiness check needs a secret, compared in constant time; without it, the route answers 404                            | `modules/health/controller.ts`                | `app.test.ts`                                                                      |
| Tampering              | Only configured origins get CORS permissions                                                                                | `app.ts`, `config.ts`                         | `app.test.ts`, `config.test.ts`                                                    |
| Tampering              | All SQL values are passed as parameters                                                                                     | `model.ts` files, `rateLimit.ts`              | Code review and CodeQL                                                             |
| Tampering              | An applied migration cannot change; only one migrator runs at a time                                                        | `db/migrate.ts`                               | `db/migrate.test.ts`                                                               |
| Tampering              | The app and the migrator refuse a database that does not match the environment                                              | `config.ts`, `db/migrate-cli.ts`              | `config.test.ts`                                                                   |
| Tampering              | Strict Content Security Policy, no framing, no content type guessing                                                        | `vercel.json`                                 | `e2e/built/headers.spec.ts`; every e2e test fails on a policy violation            |
| Information disclosure | Unexpected errors answer a generic message; the details go only to the log                                                  | `errors.ts`                                   | `app.test.ts`, `errors.test.ts`                                                    |
| Information disclosure | Logs contain no addresses, query strings, bodies, headers or tokens                                                         | `middlewares/requestLog.ts`                   | `app.test.ts`                                                                      |
| Information disclosure | Client addresses are stored only as a hash                                                                                  | `middlewares/rateLimit.ts`                    | `middlewares/rateLimit.test.ts`                                                    |
| Information disclosure | Configuration errors name the variable, never its value                                                                     | `config.ts`                                   | `config.test.ts`                                                                   |
| Information disclosure | No environment variable files; secrets are scanned before each commit, before each push and in CI, including the built site | `scripts/check-secrets.mjs`, `.gitleaks.toml` | `check-secrets.test.mjs`                                                           |
| Repudiation            | Every request has a server-generated id in the response, the error and the log                                              | `middlewares/requestId.ts`                    | `app.test.ts`                                                                      |
| Supply chain           | Exact versions, 14-day waiting period, approved install scripts, signature and vulnerability audit, license check           | `scripts/check-*.mjs`, `.npmrc`               | `check-versions.test.mjs`, `check-release-age.test.mjs`, `check-licenses.test.mjs` |
| Supply chain           | CI tools pinned by commit hash or checksum, with minimal permissions                                                        | `.github/workflows/ci.yml`                    | Code review                                                                        |

## Controls that ship with each feature

These features are not implemented yet. Each one is released only with these controls and their tests.

| Feature                 | Required controls                                                                                                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Catalog                 | Input validated with strict schemas; paginated lists; only active products are visible                                                                                                       |
| Sign-in                 | Delegated to Auth0 with PKCE; session in an `httpOnly`, `Secure` cookie; new session id at each sign-in; only a hash of the session id is stored; expiry and sign-out                        |
| Writes from the browser | `SameSite` cookie, origin check and a required custom header                                                                                                                                 |
| Permissions             | One function decides what each role may do and denies everything else; roles are stored in the database; one test per role and action                                                        |
| Admin panel             | Role authorization on every endpoint; audit log that the application can only add to; quotas for demo accounts                                                                               |
| Images                  | Type checked by content; size limit; metadata removed; file name generated by the server                                                                                                     |
| Cart and orders         | Every query filters by owner, and another customer's order answers 404; the server computes prices and totals; stock is reserved inside a transaction                                        |
| Payments                | Signed notifications; the payment is confirmed with Mercado Pago; amount and currency are compared with the order; each event is processed once; the browser can never mark an order as paid |

## OWASP Top 10 (2025)

| Risk                                       | Covered by                                                                                         |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| A01 Broken access control                  | CORS and readiness controls today; permissions and ownership checks with sign-in, admin and orders |
| A02 Security misconfiguration              | Configuration validated at startup, environment guard, security headers                            |
| A03 Software supply chain failures         | Dependency policy, pinned CI tools, CodeQL, SBOM                                                   |
| A04 Cryptographic failures                 | HTTPS enforced with HSTS; hashing and random ids from `node:crypto`; no custom cryptography        |
| A05 Injection                              | Parameterized SQL, React escaping, Content Security Policy, schema validation                      |
| A06 Insecure design                        | This document, a plan before each feature, and review of sensitive parts                           |
| A07 Authentication failures                | Delegated to Auth0, with the sign-in feature                                                       |
| A08 Software or data integrity failures    | Lockfile, signature audit, migration checksums; signed payment notifications with payments         |
| A09 Security logging and alerting failures | Structured logs with request ids; audit log with the admin panel                                   |
| A10 Mishandling of exceptional conditions  | One error handler, safe defaults, 503 on a bad configuration, transactions that roll back          |

## OWASP ASVS 5.0, level 2

| Chapter                                 | Status                                                                                   |
| --------------------------------------- | ---------------------------------------------------------------------------------------- |
| V1 Encoding and sanitization            | In place for the current routes                                                          |
| V2 Validation and business logic        | Configuration today; request schemas and business rules with each feature                |
| V3 Web frontend security                | In place: headers, Content Security Policy, same-origin API. Cookies arrive with sign-in |
| V4 API and web service                  | In place: JSON only, size limits, method checks, single error format                     |
| V5 File handling                        | With images                                                                              |
| V6 Authentication                       | With sign-in (Auth0)                                                                     |
| V7 Session management                   | With sign-in                                                                             |
| V8 Authorization                        | With sign-in and the admin panel                                                         |
| V9 Self-contained tokens                | With sign-in: the ID token is validated on the server and never sent to the browser      |
| V10 OAuth and OIDC                      | With sign-in                                                                             |
| V11 Cryptography                        | In place: only standard algorithms from `node:crypto`                                    |
| V12 Secure communication                | In place: HTTPS only, HSTS                                                               |
| V13 Configuration                       | In place: validated configuration, no secrets in files, environment guard                |
| V14 Data protection                     | Addresses hashed and logs minimized today; the rest with accounts and orders             |
| V15 Secure coding and architecture      | In place: dependency policy, SBOM, verification before each push                         |
| V16 Security logging and error handling | In place for requests and errors; the audit log arrives with the admin panel             |
| V17 WebRTC                              | Does not apply                                                                           |

Each feature adds the detail of its requirements, with the control and the test, when it is built.

## Personal data

| Data           | Purpose       | Stored in                | Kept for                                    |
| -------------- | ------------- | ------------------------ | ------------------------------------------- |
| Client address | Rate limiting | `rate_limits`, as a hash | Until the counter expires and is cleaned up |

Accounts will add the email and the Auth0 identifier. Delivery orders will add the recipient, phone and address. Nothing else is planned: data that is not needed is not collected. While the project is a demo, all of it is fictitious.
