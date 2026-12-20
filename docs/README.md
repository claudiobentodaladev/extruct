# Extruct documentation

Extruct is an **infrastructure toolkit for Express**: a hardened middleware pipeline, request validation, typed
authentication helpers, consistent error handling, distributed-ready rate limiting, request IDs, health checks and
graceful shutdown, plus optional CSRF and file-upload integrations. Express stays your framework; Extruct removes the
boilerplate every production API ends up writing and picks safe defaults for it.

This folder is the complete documentation. It is plain Markdown: it renders on GitHub, in your editor, or in any static
site generator.

## Contents

| # | Guide | What you will learn |
|---|---|---|
| 1 | [Introduction and installation](./01-introduction.md) | What Extruct is (and is not), design principles, full feature map, requirements, installation, entry points |
| 2 | [Quick start](./02-quick-start.md) | A complete, runnable API in one file: validation, login, JWT, rate limit, health, graceful shutdown |
| 3 | [Core concepts](./03-core-concepts.md) | The middleware pipeline, request lifecycle, async errors on Express 4 and 5, response shapes, extension points |
| 4 | [Configuration reference](./04-configuration.md) | Every `createApp()` option with defaults, startup checks and ready-made configuration profiles |
| 5 | [Validation](./05-validation.md) | `validate()`, error format, sanitizers, `matchedData`, schemas, `oneOf`, reusable rules, Zod pattern |
| 6 | [Security](./06-security.md) | CORS, Helmet/CSP, trust proxy, request sanitization, cookies and sessions, JWT, passwords, OAuth, logging |
| 7 | [CSRF protection](./07-csrf.md) | When you need it, setup, token delivery to SPAs and forms, options, failure modes |
| 8 | [Authentication and authorization](./08-authentication.md) | Passwords, JWT, sessions, roles and custom checks, Passport local/OAuth, typed users |
| 9 | [Error handling](./09-error-handling.md) | `AppError`, every error class, the error handler, Problem Details, converters, the full error-code catalogue |
| 10 | [Rate limiting](./10-rate-limiting.md) | Limiters, presets, shared stores (Redis), fail-open/closed, per-user keys, headers |
| 11 | [File uploads](./11-file-uploads.md) | `createUpload()`, limits, MIME/extension/signature checks, storage, errors, production guidance |
| 12 | [Responses, request IDs and environment](./12-responses-and-utilities.md) | `sendSuccess`, `HttpStatus`, request IDs and log correlation, `loadEnv` |
| 13 | [Health checks and server lifecycle](./13-health-and-lifecycle.md) | Liveness/readiness, `bootstrap()`, safety nets, graceful shutdown |
| 14 | [TypeScript](./14-typescript.md) | Inference, generics, declaration merging, exported types |
| 15 | [Testing your app](./15-testing.md) | App factories, supertest patterns for auth, sessions, CSRF, uploads, rate limits; Express 4/5 matrix |
| 16 | [Deployment](./16-deployment.md) | Production checklist, reverse proxies, Docker, Kubernetes, shutdown, Express 4 vs 5 |
| 17 | [Recipes](./17-recipes.md) | End-to-end patterns: JWT API, SPA with sessions + CSRF, RBAC, OAuth, uploads, API keys |
| 18 | [Troubleshooting and FAQ](./18-troubleshooting.md) | Symptom, cause, fix |
| 19 | [Migrating from 0.1](./19-migration.md) | What changed in 0.2, and how to restore or adapt behaviour |
| 20 | [API reference](./20-api-reference.md) | Every export of `extruct`, `extruct/csrf` and `extruct/upload` |

## Find it fast

| I want to... | Go to |
|---|---|
| Get a secure Express API running in minutes | [Quick start](./02-quick-start.md) |
| Validate request bodies, queries, params, headers | [Validation](./05-validation.md) |
| Return a consistent JSON error for everything | [Error handling](./09-error-handling.md) |
| Hash passwords, issue and verify JWTs | [Authentication](./08-authentication.md#passwords) |
| Log in with sessions, Google or GitHub | [Authentication](./08-authentication.md#sessions), [Recipes](./17-recipes.md#google-oauth-login-with-sessions) |
| Restrict routes by role or ownership | [Authentication](./08-authentication.md#authorization) |
| Allow my frontend on another origin | [Security: CORS](./06-security.md#cors) |
| Protect cookie-authenticated forms and SPAs | [CSRF protection](./07-csrf.md) |
| Limit login attempts, limit per user, share counters across servers | [Rate limiting](./10-rate-limiting.md) |
| Accept file uploads safely | [File uploads](./11-file-uploads.md) |
| Add request IDs to logs and error bodies | [Request IDs](./12-responses-and-utilities.md#request-ids) |
| Add `/healthz` and `/readyz` for Kubernetes | [Health checks](./13-health-and-lifecycle.md#health-checks) |
| Shut down without dropping requests | [Lifecycle](./13-health-and-lifecycle.md#graceful-shutdown) |
| Run behind nginx, a load balancer or a CDN | [Security: trust proxy](./06-security.md#trust-proxy), [Deployment](./16-deployment.md) |
| Write tests for my API | [Testing](./15-testing.md) |
| Fix a hanging request, a CSRF 403, a 429 for everyone | [Troubleshooting](./18-troubleshooting.md) |
| Upgrade from 0.1 | [Migration](./19-migration.md) |

## Feature coverage

| Area | Import | Main exports | Guide |
|---|---|---|---|
| App factory | `extruct` | `createApp`, `createRouter`, `asyncHandler` | [3](./03-core-concepts.md), [4](./04-configuration.md) |
| Validation | `extruct` | `validate`, `body`, `query`, `param`, `header`, `cookie`, `checkSchema`, `matchedData`, `oneOf` | [5](./05-validation.md) |
| Security defaults | `extruct` | `createApp` options, `createSanitizeRequest`, `hardenSessionOptions`, `getSafeRedirect` | [6](./06-security.md) |
| CSRF | `extruct/csrf` | `createCsrfProtection` | [7](./07-csrf.md) |
| Auth | `extruct` | `hashPassword`, `verifyPassword`, `signToken`, `verifyToken`, `jwtAuth`, `sessionAuth`, `loginSession`, `logoutSession`, `authorize`, `getUser`, `requireUser` | [8](./08-authentication.md) |
| Passport | `extruct` | `localStrategy`, `localLoginHandler`, `oauth2Strategy`, `googleOAuthStrategy`, `githubOAuthStrategy`, `mountOAuthRoutes`, `configurePassport` | [8](./08-authentication.md#passport) |
| Errors | `extruct` | `AppError` + 11 subclasses, `createErrorHandler`, `createNotFoundHandler`, `defineErrorConverter`, `registerErrorConverter` | [9](./09-error-handling.md) |
| Rate limiting | `extruct` | `createRateLimiter`, `createRateLimiterPreset`, `rateLimitPresets`, `userKeyGenerator`, `ipBasedKey` | [10](./10-rate-limiting.md) |
| Uploads | `extruct/upload` | `createUpload`, `createDiskStorage`, `getUploadedFiles`, `sanitizeFilename`, upload error classes | [11](./11-file-uploads.md) |
| Responses | `extruct` | `sendSuccess`, `HttpStatus` | [12](./12-responses-and-utilities.md) |
| Request IDs | `extruct` | `requestId`, `getRequestId` | [12](./12-responses-and-utilities.md#request-ids) |
| Environment | `extruct` | `loadEnv` | [12](./12-responses-and-utilities.md#environment-variables) |
| Health | `extruct` | `createHealthRouter` | [13](./13-health-and-lifecycle.md) |
| Lifecycle | `extruct` | `bootstrap`, `startServer`, `registerProcessSafetyNets` | [13](./13-health-and-lifecycle.md#server-lifecycle) |

## Conventions used in these docs

- Examples import from `extruct`, `extruct/csrf` and `extruct/upload`. If you publish the package under a scope, substitute
  your package name.
- "Native" options are the exact option types of the underlying package (Helmet, `cors`, `express-session`,
  `express-rate-limit`, Multer, ...), so that package's own documentation applies in full.
- Snippets use `process.env.X!` for secrets to keep them short. In real code, validate the environment at startup
  ([`loadEnv`](./12-responses-and-utilities.md#environment-variables)).
- Values such as `db`, `store`, `loadUser` and `redis` stand for your own code or infrastructure; Extruct deliberately has
  no database layer.
- JSON response examples in these guides were produced by running the library, not written by hand. Where something was
  *not* verified (for example, behaviour against a live Redis or a live OAuth provider) the text says so.
- Guides 1-19 end with a link to the next one; every guide can also be read on its own.
