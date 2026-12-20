# 1. Introduction and installation

Extruct is an **infrastructure toolkit for Express**, not an application framework. It wires the middleware every production
API needs (security headers, body parsing, rate limiting, sessions, validation, error handling, auth helpers) with safe
defaults, and then gets out of the way. Express stays your framework, every option is the native option of the underlying
package, and there is no database, ORM, DI container or mandated project structure.

```ts
import { createApp, createRouter, errorHandler, notFoundHandler } from "extruct";

const app = createApp({ trustProxy: 1, requestId: true });

const users = createRouter();
users.get("/:id", async (req, res) => {          // async errors reach the error handler on Express 4 and 5
  res.json(await loadUser(req.params.id));
});

app.use("/users", users);
app.use(notFoundHandler);
app.use(errorHandler);                           // always last
app.listen(3000);
```

## Design principles

1. **Infrastructure, not a framework.** You keep control of routing, project layout and data access. Extruct provides
   middleware, helpers and conventions; nothing in your code has to extend a base class or be registered with a container.
2. **Native options everywhere.** Where Extruct wraps a package, the option type is that package's own type
   (`CorsOptions`, Helmet's options, `SessionOptions`, `express-rate-limit`'s `Options`, Multer's `StorageEngine`).
   There is no second configuration language to learn.
3. **Secure by default, explicit when relaxing.** CORS is off, `X-Forwarded-*` is ignored, bodies are limited to 100 kB,
   the CSP forbids everything, stack traces are hidden, sessions are hardened. Every relaxation is one explicit option,
   and a few dangerous combinations (for example `credentials: true` with `origin: "*"`) refuse to start.
4. **Errors are values with stable codes.** Every failure Extruct produces has a machine-readable `code`, a status, an
   "operational" flag that decides whether the message may reach a client, and the original error as `cause`.
5. **No global monkey-patching.** Async-error handling patches the specific app/router *instance* you create, never
   Express's prototypes. Type augmentation is limited to one optional field (`Request.requestId`).
6. **Optional means optional.** CSRF and uploads live in separate entry points with optional peer dependencies. The main
   entry point never imports them.

## Feature map

| Area | What you get | Guide |
|---|---|---|
| **App factory** | `createApp()` builds an Express app with a fixed, documented middleware order; `createRouter()` gives routers the same async-error handling | [3](./03-core-concepts.md), [4](./04-configuration.md) |
| **Validation** | `validate()` turns `express-validator` chains into one middleware that answers with a uniform `400` and a list of `{ field, message }` | [5](./05-validation.md) |
| **Security** | Helmet with an API CSP, opt-in CORS with unsafe-combination checks, trust-proxy guidance, 100 kB body limit, `hpp`, opt-in request sanitizer, hardened sessions | [6](./06-security.md) |
| **CSRF** | Signed, session-bound double-submit tokens via `csrf-csrf` | [7](./07-csrf.md) |
| **Authentication** | bcrypt (cost 12), JWT (HS256 by default), sessions with fixation protection, Passport local + OAuth2 (Google, GitHub, generic) | [8](./08-authentication.md) |
| **Authorization** | `authorize()` by role or by arbitrary async check; typed `getUser` / `requireUser` | [8](./08-authentication.md#authorization) |
| **Errors** | `AppError` hierarchy, error handler that fails closed, RFC 9457 output, converters for third-party errors, 404 handler | [9](./09-error-handling.md) |
| **Rate limiting** | `express-rate-limit` 8 with error-pipeline integration, presets, per-user keys, shared stores, explicit fail-open/fail-closed | [10](./10-rate-limiting.md) |
| **Uploads** | Multer 2 with finite limits, MIME/extension/signature checks, random file names, cleanup, typed errors | [11](./11-file-uploads.md) |
| **Responses** | `sendSuccess`, `HttpStatus` | [12](./12-responses-and-utilities.md) |
| **Observability** | Request IDs (log correlation, error bodies, morgan token), health endpoints | [12](./12-responses-and-utilities.md#request-ids), [13](./13-health-and-lifecycle.md) |
| **Environment** | `loadEnv()` over `dotenv` with fail-fast required variables | [12](./12-responses-and-utilities.md#environment-variables) |
| **Lifecycle** | `bootstrap()`: process safety nets, pre-start hook, listen, graceful shutdown | [13](./13-health-and-lifecycle.md) |
| **TypeScript** | Generic `jwtAuth<TPayload, TUser>`, `sessionAuth<TUser>`, `authorize<TUser>`; dual ESM/CJS declarations | [14](./14-typescript.md) |

## How it fits together

```
                 your routes, controllers, services, database  (yours)
                                  |
   +------------------------------+-------------------------------+
   |                          Extruct                             |
   |  createApp / createRouter   validate   auth helpers   errors |
   |  rate limiter   request id   health   bootstrap   sanitizer  |
   |  optional entry points:  extruct/csrf     extruct/upload     |
   +------------------------------+-------------------------------+
                                  |
     express  helmet  cors  morgan  hpp  compression  cookie-parser  express-session
     express-rate-limit  express-validator  jsonwebtoken  bcrypt  passport (+ strategies)  dotenv
                      optional peers:  csrf-csrf   multer
```

| Package | Used for | Where Extruct adds to it |
|---|---|---|
| `helmet` | Security headers | API-oriented CSP default |
| `cors` | Cross-origin requests | Off by default; rejects reflect-all + credentials |
| `morgan` | Access logs | Format by environment; `:id` token when request IDs are on |
| `express-rate-limit` | Counting and limiting | Error-pipeline integration, presets, key helpers, store-failure policy |
| `express-validator` | Validation chains | `validate()` result handling and uniform error body |
| `express-session` | Sessions | Mandatory secret, hardened cookie defaults, production warnings |
| `cookie-parser` | Cookies | Opt-in |
| `hpp` | HTTP parameter pollution | Enabled by default |
| `compression` | Response compression | Enabled by default |
| `jsonwebtoken` | JWT | HS256-only default, typed middleware, error conversion |
| `bcrypt` | Password hashing | Cost 12, floor 10, 72-byte guard |
| `passport` (+ local, oauth2, google, github) | Strategies | Typed wrappers, timing-safe local strategy, OAuth `state` on by default |
| `dotenv` | `.env` loading | Required-variable check |
| `csrf-csrf` *(optional)* | CSRF | Session binding, error conversion |
| `multer` *(optional)* | Multipart uploads | Limits, checks, naming, cleanup, errors |

## Entry points

| Import | Contents | Extra install |
|---|---|---|
| `extruct` | Everything except CSRF and uploads | none |
| `extruct/csrf` | `createCsrfProtection` | `npm install csrf-csrf` |
| `extruct/upload` | `createUpload`, `createDiskStorage`, upload errors and helpers | `npm install multer` (+ `-D @types/multer`) |

The package is `sideEffects: false`, ships ES modules (`.mjs`) and CommonJS (`.js`) with matching declarations
(`.d.mts` / `.d.ts`) for every entry point, and shares one copy of `AppError` between entry points when bundled
(`isAppError()` also recognises errors created by another copy).

## Requirements

| | |
|---|---|
| Node.js | `>=18.18` declared. The test suite has been run on Node 22 only. |
| Express | `>=4.18 <6`. Express 4 and Express 5 are both exercised by the automated tests (see [Deployment](./16-deployment.md#express-4-and-express-5)). |
| TypeScript | Optional. Declarations ship for ESM and CommonJS; verified with TypeScript 5.9. |

## Installation

```bash
npm install extruct express
```

> The examples in these docs import from `extruct`. If you consume the package under a scoped name, install and import
> that name instead.

Optional integrations are separate entry points with **optional peer dependencies**; install them only if you use them.

| Feature | Import | Install |
|---|---|---|
| CSRF protection | `extruct/csrf` | `npm install csrf-csrf` |
| File uploads | `extruct/upload` | `npm install multer` (+ `npm install -D @types/multer` for TypeScript) |
| Distributed rate limiting | main entry | a store package, for example `npm install rate-limit-redis redis` |
| Production sessions | main entry | a session store for your database, for example `connect-redis` |

The main entry (`extruct`) never imports an optional peer, so it works without them.

### Module systems

```ts
// ESM / TypeScript
import { createApp } from "extruct";
import { createCsrfProtection } from "extruct/csrf";
```

```js
// CommonJS
const { createApp } = require("extruct");
const { createUpload } = require("extruct/upload");
```

## What is deliberately not included

A database or ORM, a DI container, controllers/services/repositories, a cloud-storage SDK, Redis as a requirement,
automatic route discovery, or automatic schema/OpenAPI generation. (An OpenAPI builder and interactive docs router existed
in earlier snapshots and have been removed; see the [changelog](../CHANGELOG.md).)

## Stability and versioning

Extruct is at `0.x`: minor releases may contain breaking changes, and `0.2.0` changed several security defaults on purpose.
Read [Migrating from 0.1](./19-migration.md) before upgrading, and pin a minor version in production.

## Where to go next

New here: [Quick start](./02-quick-start.md), then [Core concepts](./03-core-concepts.md). Building something specific: use the
[index](./README.md#find-it-fast).

Next: [Quick start](./02-quick-start.md).
