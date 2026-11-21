# 3. Core concepts

## The pipeline

`createApp()` returns a normal Express app with these middleware mounted **in this order** (each is skipped when you
pass `false` or when it is opt-in and not configured):

| # | Middleware | Why it is here |
|---|---|---|
| - | `trust proxy` setting | Only set if you configure `trustProxy`. |
| 1 | `requestId()` (opt-in) | Every later log line and error can carry the id. |
| 2 | `morgan` | Access logs, including requests that are rejected later. |
| 3 | `helmet` | Security headers on every response, including errors. |
| 4 | `cors` (opt-in) | So 429/413 responses also carry CORS headers and browsers can read them. |
| 5 | rate limiter | Before body parsing and session lookups, so rejected clients cost almost nothing. |
| 6 | `express.json` / `express.urlencoded` | Size-limited (`100kb` default). |
| 7 | `cookie-parser` (opt-in) | |
| 8 | `express-session` (opt-in, hardened) | |
| 9 | `compression` | |
| 10 | request sanitizer (opt-in) | After parsing, so it sees parsed `body`/`query`. |
| 11 | `hpp` | HTTP parameter pollution protection. |
| 12 | Passport (opt-in) | After sessions. |

Mount your routes after `createApp()`, then `notFoundHandler`, then `errorHandler`. The error handler must be last.

## Async errors

On **Express 4**, a rejected promise or a throw inside an `async` handler normally hangs the request. `createApp()` and
`createRouter()` patch **that app/router instance only** (never Express's prototypes) so such errors reach `next(err)`.
Sub-apps and routers passed to `app.use()` are left untouched so Express's mounting keeps working.

On **Express 5**, Express does this natively. Extruct detects the major version from Express's API surface and does not
wrap anything, so `next(err)` is never called twice. `asyncHandler(fn)` remains available and is a no-op on Express 5.

Use `createRouter()` (not `express.Router()`) so routers get the same treatment on Express 4.

## Errors are values with codes

Throw an `AppError` (or one of its subclasses) anywhere; the error handler turns it into a JSON response.
Every error has a **stable `code`** (`"BAD_REQUEST"`, `"FILE_TOO_LARGE"`, ...), a `statusCode`, an `isOperational` flag
(safe to show to clients or not), optional client-safe `details`, and the original error as `cause`.
See [Error handling](./07-error-handling.md).

## Response shapes

Success (helper): `{ "success": true, "message": "...", "data": ... }`.
Error (default, unchanged since 0.1): `{ "success": false, "message": "...", "errors": ... }`.
Adding `code`/`requestId`, or switching to RFC 9457, is opt-in per handler.

## Secure by default, explicit when relaxing

Defaults err on the side of refusing: CORS off, `X-Forwarded-*` ignored, API-only CSP, 100 kB bodies, sanitizer off
(because it changes input), stack traces hidden. Every relaxation is one explicit option, documented in
[Configuration](./04-configuration.md) and explained in [Security](./05-security.md).
