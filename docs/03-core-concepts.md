# 3. Core concepts

## The pipeline

`createApp()` returns a normal Express app with these middleware mounted **in this order**. Each one is skipped when you pass
`false`, or when it is opt-in and not configured.

| # | Middleware | Default | Why it sits here |
|---|---|---|---|
| - | `trust proxy` setting | not set | Must exist before anything reads `req.ip`, `req.secure` or `req.protocol`. Only set when you configure `trustProxy`. |
| 1 | `requestId()` | off | Every later log line and error can carry the id. Also registers the `:id` morgan token. |
| 2 | `morgan` | on (`combined` in production, `dev` otherwise) | Access logs, including for requests that are rejected later. |
| 3 | `helmet` | on (API CSP) | Security headers on every response, including error responses. |
| 4 | `cors` | off | So `429`/`413` responses also carry CORS headers and browsers can read them. |
| 5 | rate limiter | on (100 / 15 min, in-memory) | Before body parsing and session lookups, so rejected clients cost almost nothing. |
| 6 | `express.json` / `express.urlencoded` | on, `100kb` | Size-limited. |
| 7 | `cookie-parser` | off | Needed by signed cookies and by [CSRF](./07-csrf.md). |
| 8 | `express-session` | off (hardened when on) | After cookies. |
| 9 | `compression` | on | |
| 10 | request sanitizer | off | After parsing, so it sees the parsed `body` and `query`. |
| 11 | `hpp` | on | HTTP parameter pollution protection. |
| 12 | Passport (`initialize`, `session`) | off | After sessions. |

Then **your** code: health routes, your own authentication, CSRF, routers. Finally `notFoundHandler` and `errorHandler`.

### Request lifecycle

```
client
  |
  v
trust proxy -> requestId -> morgan -> helmet -> cors -> rate limiter       <- rejected here: 429 (+ CORS/Helmet headers)
  -> json/urlencoded -> cookie-parser -> session -> compression
  -> sanitizer -> hpp -> passport                                          <- rejected here: 413 / 400 (malformed body)
  |
  v
your middleware:  health router -> csrf.protect -> authentication -> routers
  |                                                      |
  |   validate(...) -> authorize(...) -> handler         |   anything throws or calls next(err)
  v                                                      v
notFoundHandler  ---------------------------------->  errorHandler  ->  JSON error (or Problem Details)
```

Rules of thumb:

- Mount your routes **after** `createApp()`, then `notFoundHandler`, then `errorHandler`. The error handler must be last.
- Anything that can respond (Helmet, CORS, rate limiter) runs before anything that is expensive (parsing, sessions).
- Rate limiters keyed on `req.user` must be mounted **after** authentication ([Rate limiting](./10-rate-limiting.md#by-ip-vs-by-user)).
- Sessions come before CSRF and Passport; CSRF comes after sessions and before routes.

## Async errors

Plain Express 4 never calls `next(err)` for a rejected promise or a throw inside an `async` handler: the request simply hangs and
the process may later crash on the unhandled rejection. Extruct fixes this **per instance**.

| Express | What Extruct does |
|---|---|
| **4** | `createApp()` and `createRouter()` patch **that app/router instance only** (`get`, `post`, `put`, `patch`, `delete`, `head`, `options`, `all`, `use`), never Express's prototypes, so rejected promises reach `next(err)`. Routers and sub-apps passed to `app.use()` are left untouched so Express's mounting keeps working. Error-handling middleware keeps its arity of 4. |
| **5** | Express does this natively. Extruct detects the major version from Express's API surface and wraps nothing, so `next(err)` is never called twice. `asyncHandler(fn)` stays available and is a no-op. |

### What is *not* wrapped on Express 4

Checked against Express 4.22 (the `router.param` row follows from the source, which patches only the methods listed above):
these registration paths bypass the instance patch, and a rejection inside them hangs the request **and** surfaces as an
unhandled rejection.

| Registration style | Async errors handled on Express 4? | Fix |
|---|---|---|
| `app.get/post/...`, `app.use(...)` on a `createApp()` app | yes | |
| `router.get/post/...` on a `createRouter()` router | yes | |
| Arrays of handlers (`app.get("/x", [a, b])`) | yes | |
| `app.route("/x").get(async ...)` and `router.route("/x")...` | **no** | Wrap with `asyncHandler(...)` |
| Routers created with `express.Router()` | **no** | Use `createRouter()` instead |
| `router.param(...)` callbacks | **no** | Wrap with `asyncHandler(...)` or call `next(err)` yourself |

```ts
import { asyncHandler, createRouter } from "extruct";

const router = createRouter({ mergeParams: true });          // accepts the same options as express.Router()

router.route("/orders/:id")
  .get(asyncHandler(async (req, res) => res.json(await loadOrder(req.params.id))))
  .delete(asyncHandler(async (req, res) => { await removeOrder(req.params.id); res.status(204).end(); }));
```

On Express 5 all of the above work without wrapping, and `asyncHandler` costs nothing.

## Errors are values with codes

Throw an `AppError` (or one of its subclasses) anywhere; the error handler turns it into a JSON response. Every error has a
**stable `code`** (`"BAD_REQUEST"`, `"FILE_TOO_LARGE"`, ...), a `statusCode`, an `isOperational` flag (safe to show to clients or
not), optional client-safe `details`, extra body fields, and the original error as `cause`.

```ts
throw new NotFoundError("Order not found");                       // 404 NOT_FOUND
throw new BadRequestError("Invalid coupon", [{ field: "coupon", message: "Expired" }], { code: "COUPON_EXPIRED" });
```

Errors thrown by third-party middleware (malformed JSON, oversized bodies, expired JWTs, `http-errors` style 4xx) are
converted into the same shape, and anything unrecognised becomes a generic `500` whose message never reaches the client.
See [Error handling](./09-error-handling.md).

## Response shapes

| Kind | Shape | Produced by |
|---|---|---|
| Success | `{ "success": true, "message": "...", "data"?: ... }` | [`sendSuccess`](./12-responses-and-utilities.md#sendsuccess) (a convenience, not required) |
| Error (default) | `{ "success": false, "message": "...", "errors"?: ..., ...extra }` | `errorHandler` |
| Error (opt-in additions) | adds `code` and `requestId` | `createErrorHandler({ includeCode, includeRequestId })` |
| Error (RFC 9457) | `application/problem+json` | `createErrorHandler({ problemDetails })` |
| Error (fully custom) | anything | `createErrorHandler({ formatResponse })` |

## Secure by default, explicit when relaxing

Defaults err on the side of refusing: CORS off, `X-Forwarded-*` ignored, API-only CSP, 100 kB bodies, sanitizer off (because it
changes input), stack traces hidden, `credentials` + reflect-all origin rejected at startup. Every relaxation is one explicit
option, documented in [Configuration](./04-configuration.md) and explained in [Security](./06-security.md).

## Native options, not wrappers

When an option says "native", it is the exact type of the underlying package. You can paste examples from the Helmet, `cors`,
`express-session`, `express-rate-limit`, Multer or `express-validator` documentation unchanged.

## Process-wide state to be aware of

Extruct avoids hidden state, but a few things are global by nature:

| State | Why | What to do |
|---|---|---|
| Error converters registered with `registerErrorConverter` | One registry per process (per copy of the module) | Register once, at startup, before serving traffic |
| The `passport` singleton | Passport itself is a singleton | Configure once (`createApp({ passport })` or `configurePassport`) |
| The morgan `:id` token | `morgan.token()` is global | Only matters if you register your own `id` token |
| The local-strategy dummy hash | Computed lazily once, at the default cost | Nothing |

## Extension points

| Where | Hook |
|---|---|
| Error responses | `formatResponse`, `problemDetails`, `onUnexpectedError`, `registerErrorConverter` |
| Rate limiting | `store`, `keyGenerator`, `skip`, `limit` (function), `handler`, `onStoreError` |
| Authentication | `getToken`, `resolveUser`, `verifyOptions`, custom Passport strategies |
| Authorization | `check`, `getRoles` |
| Uploads | `storage` (any Multer engine), `fileFilter`, `verifyContent`, `extension` |
| CSRF | `getSessionIdentifier`, `getToken`, `skip`, `skipBearerRequests` |
| Request IDs | `generate`, `validate`, `header` |
| Health | `checks`, `isReady` |
| Lifecycle | `onBeforeStart`, `onShutdown` |

Next: [Configuration reference](./04-configuration.md).
