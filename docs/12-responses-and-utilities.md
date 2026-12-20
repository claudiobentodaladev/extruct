# 12. Responses, request IDs and environment

Small, focused utilities that every API ends up needing.

## Contents

- [`sendSuccess`](#sendsuccess)
- [`HttpStatus`](#httpstatus)
- [Request IDs](#request-ids)
- [Environment variables](#environment-variables)

## `sendSuccess`

```ts
import { sendSuccess, HttpStatus } from "extruct";

sendSuccess(res, { message: "Fetched", data: user });                                  // 200
sendSuccess(res, { status: HttpStatus.CREATED, message: "Created", data: { id } });    // 201
sendSuccess(res, { message: "Done" });                                                 // no data key
```

```ts
function sendSuccess<T>(response: Response, options: { status?: number; message: string; data?: T }): Response;
```

Always sends `{ "success": true, "message": "...", "data"?: ... }` with the given status (default `200`).

| Call | Body (captured) |
|---|---|
| `{ message: "ok" }` | `{"success":true,"message":"ok"}` |
| `{ status: 201, message: "created", data: { id: 1 } }` | `{"success":true,"message":"created","data":{"id":1}}` |
| `{ message: "nodata", data: null }` | `{"success":true,"message":"nodata","data":null}` |

`data` is omitted entirely when it is `undefined`, but an explicit `null` is sent as `null`.

Using it is optional: it exists so success bodies mirror the error shape (`success` flag + `message`). Plain `res.json()` works
alongside it. For `204 No Content` do not use `sendSuccess` (a 204 has no body); use `res.status(204).end()`.

## `HttpStatus`

A constant object (`as const`) with the codes Extruct itself uses, and `HttpStatusCode`, the union of its values.

| Name | Value | | Name | Value |
|---|---|---|---|---|
| `OK` | 200 | | `UNPROCESSABLE_ENTITY` | 422 |
| `CREATED` | 201 | | `PAYLOAD_TOO_LARGE` | 413 |
| `ACCEPTED` | 202 | | `UNSUPPORTED_MEDIA_TYPE` | 415 |
| `NO_CONTENT` | 204 | | `TOO_MANY_REQUESTS` | 429 |
| `BAD_REQUEST` | 400 | | `INTERNAL_SERVER_ERROR` | 500 |
| `UNAUTHORIZED` | 401 | | `SERVICE_UNAVAILABLE` | 503 |
| `FORBIDDEN` | 403 | | | |
| `NOT_FOUND` | 404 | | | |
| `CONFLICT` | 409 | | | |

```ts
res.status(HttpStatus.ACCEPTED).json({ jobId });
```

## Request IDs

A request ID is a unique value attached to every request, returned to the client, written to logs and (optionally) included in
error bodies, so one failing request can be traced across your logs, your support tickets and downstream services.

```ts
const app = createApp({ requestId: true });                           // or an options object
// then:  req.requestId, res.locals.requestId, response header X-Request-Id; morgan token :id is registered
app.use(createErrorHandler({ includeRequestId: true }));
```

The middleware runs first in the pipeline, so even rate-limited and rejected requests carry an id. Standalone use:

```ts
import { requestId, getRequestId } from "extruct";
router.use(requestId({ header: "X-Correlation-ID" }));
const id = getRequestId(req);                                         // string | undefined
```

### Options (`RequestIdOptions`)

| Option | Default | Meaning |
|---|---|---|
| `header` | `"X-Request-Id"` | Header for both the incoming and the outgoing id |
| `trustIncoming` | `false` | Accept an inbound id if it passes `validate` |
| `generate` | `crypto.randomUUID` | Custom generator (ULID, nanoid, ...) |
| `validate` | `/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/` | Validation for incoming ids |
| `setResponseHeader` | `true` | Echo the id in the response header |

Verified behaviour:

| Setup | Incoming `X-Request-Id` | Resulting id |
|---|---|---|
| `requestId: true` | `abc-123` | a fresh UUID (incoming ignored) |
| `{ trustIncoming: true }` | `abc-123` | `abc-123` |
| `{ trustIncoming: true }` | `bad id!` (fails validation) | a fresh UUID |

Enable `trustIncoming` only behind a gateway you control that sets the header itself; otherwise clients could choose the identifiers
that appear in your logs.

### Using the id

```ts
// Access log line with the id
createApp({ requestId: true, morgan: ":id :method :url :status :response-time ms" });

// Structured logging
app.use((req, res, next) => { req.log = logger.child({ requestId: req.requestId }); next(); });

// Forward to downstream services
await fetch(url, { headers: { "X-Request-Id": req.requestId! } });

// Show it to users so support can find the request
// Error body (includeRequestId):  { "success": false, "message": "...", "requestId": "38ce9c49-..." }
```

In Problem Details responses `requestId` is included whenever the middleware ran.

TypeScript: Extruct adds exactly one global augmentation, `Express.Request.requestId?: string`.

## Environment variables

`loadEnv()` wraps [`dotenv`](https://github.com/motdotla/dotenv) and fails fast when required variables are missing.

```ts
function loadEnv(options?: LoadEnvOptions): void;

interface LoadEnvOptions extends DotenvConfigOptions {   // native dotenv options: path, encoding, override, quiet, ...
  required?: string[];
}
```

```ts
import { loadEnv } from "extruct";

loadEnv({ required: ["PORT", "JWT_SECRET", "DATABASE_URL"] });
loadEnv({ path: [".env.local", ".env"] });                // native dotenv options pass through
loadEnv({ quiet: true });                                 // silence dotenv's startup message (dotenv >= 17 logs one)
```

| Behaviour | Detail |
|---|---|
| Missing `.env` | Not an error (variables may come from CI, Docker, the shell), **unless** you pass an explicit `path` |
| Other read errors | Thrown |
| `required` | Checks every listed name and throws **one** error naming all missing ones: `Missing required environment variable(s): PORT, JWT_SECRET` |
| What counts as missing | Unset **or an empty string** |
| Existing variables | Not overridden unless you pass `override: true` (dotenv default) |

### Call it before anything reads `process.env`

In CommonJS, calling `loadEnv()` at the top of the entry file works. In **native ES modules**, static `import` statements are hoisted
and evaluated *before* the rest of the file, so this does **not** work:

```ts
// server.ts (ESM)  -- WRONG: ./app is evaluated before loadEnv() runs
import { loadEnv } from "extruct";
import app from "./app";
loadEnv({ required: ["PORT"] });
```

Use one of these instead:

```ts
// env.ts
import { loadEnv } from "extruct";
loadEnv({ required: ["PORT", "JWT_SECRET"] });

// server.ts -- imports are evaluated in order, so ./env runs first
import "./env";
import app from "./app";
```

```ts
// or dynamic import after loading (ESM with top-level await)
import { loadEnv } from "extruct";
loadEnv({ required: ["PORT"] });
const { default: app } = await import("./app");
```

### Typed configuration

```ts
// config.ts
import { loadEnv } from "extruct";
loadEnv({ required: ["PORT", "JWT_SECRET", "SESSION_SECRET"] });

export const config = {
  port: Number(process.env.PORT),
  jwtSecret: process.env.JWT_SECRET!,
  sessionSecret: process.env.SESSION_SECRET!,
  isProduction: process.env.NODE_ENV === "production",
} as const;
```

Never commit `.env`; in production prefer your platform's secret manager and inject variables at runtime.

Next: [Health checks and server lifecycle](./13-health-and-lifecycle.md).
