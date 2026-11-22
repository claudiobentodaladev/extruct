# Extruct

A structured **toolkit for Express**: secure-by-default middleware, consistent error handling, typed auth helpers, distributed-ready rate limiting, request
IDs and health checks, plus optional CSRF, file-upload and OpenAPI/interactive-docs integrations.

Extruct is infrastructure, not a framework. Express stays your framework; options are the native options of the underlying packages; there is no database,
ORM, DI container or required project structure.

```bash
npm install extruct express
```

```ts
import { createApp, createRouter, errorHandler, notFoundHandler, createRateLimiterPreset, requestId } from "extruct";

const app = createApp({
  trustProxy: 1,                                            // only if you run behind exactly one proxy
  cors: { origin: ["https://app.example.com"], credentials: true },
  requestId: true,
});

const users = createRouter();
users.get("/:id", async (req, res) => {                     // async errors reach the error handler (Express 4 and 5)
  res.json(await loadUser(req.params.id));
});
users.post("/login", createRateLimiterPreset("login"), loginHandler);

app.use("/users", users);
app.use(notFoundHandler);
app.use(errorHandler);                                      // last
app.listen(3000);
```

## What you get

- **Safer defaults:** CORS off until configured, `X-Forwarded-*` ignored until you set `trustProxy`, API-oriented CSP, 100 kB body limit with consistent `413`s,
  hardened session cookies, HS256-only JWT verification, bcrypt cost 12, error responses that never leak internals.
- **Express 4 and 5:** the same test suite runs against both; async-error wrapping applies only where Express needs it.
- **Errors:** `AppError` with stable `code` and `cause`, typed converters, optional RFC 9457 Problem Details. The default response shape is unchanged.
- **Rate limiting** on `express-rate-limit` 8: any store (Redis via `rate-limit-redis`, or your own), per-endpoint presets, per-user keys, explicit fail-open/fail-closed.
- **TypeScript first:** generic `jwtAuth<TPayload, TUser>`, `sessionAuth<TUser>`, `authorize<TUser>`; no library-owned session/user augmentations to fight with.
- **Optional, separate entry points:** `/csrf` (`csrf-csrf`), `/upload` (Multer), `/openapi` (document builder), `/docs` (interactive explorer, off in production by default).
- **Operations:** request IDs, liveness/readiness health checks, graceful shutdown.

## Documentation

Start at **[DOCS.md](./DOCS.md)**: introduction, quick start, core concepts, configuration, security, authentication, errors, rate limiting, uploads,
TypeScript, OpenAPI, deployment, migration from 0.1, and the complete API reference. Runnable code is in [`examples/`](./examples).
Upgrading? Read the **[migration guide](./docs/13-migration.md)** first: 0.2.0 changes several insecure defaults.

## Not included

Database/ORM, DI, controllers/services, cloud storage SDKs, a mandatory Redis, automatic route discovery or schema generation.

## Development

```bash
npm run verify    # typecheck, build, tests on Express 4 and 5, type tests, package checks
```

See [CHANGELOG.md](./CHANGELOG.md).
