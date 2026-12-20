# 9. Error handling

Every failure in an Extruct application ends in the same place: `errorHandler`. Your code throws typed errors; libraries throw
their own; Extruct converts all of them into one safe JSON shape and never leaks internals.

## Contents

- [Throwing errors](#throwing-errors)
- [Error anatomy](#error-anatomy)
- [Error classes](#error-classes)
- [Operational vs non-operational errors](#operational-vs-non-operational-errors)
- [The error handler](#the-error-handler)
- [Response examples](#response-examples)
- [RFC 9457 Problem Details](#rfc-9457-problem-details)
- [Custom response bodies](#custom-response-bodies)
- [Logging unexpected errors](#logging-unexpected-errors)
- [Not found handler](#not-found-handler)
- [Third-party errors](#third-party-errors)
- [Error code catalogue](#error-code-catalogue)
- [Handling errors on the client](#handling-errors-on-the-client)
- [Testing errors](#testing-errors)

## Throwing errors

```ts
import { BadRequestError, NotFoundError, AppError } from "extruct";

throw new NotFoundError("Order not found");
throw new BadRequestError("Invalid coupon", [{ field: "coupon", message: "Expired" }]);   // details are typed: BadRequestError<TDetails>
throw new BadRequestError("Bad input", undefined, { code: "COUPON_EXPIRED", cause: originalError });
throw new AppError({ message: "Teapot", statusCode: 418, code: "TEAPOT", hint: "extra keys are merged into the body" });
```

Throw from sync or async handlers, from middleware, or pass to `next(error)`; on Express 4 and 5 it ends up in the error handler
([Core concepts](./03-core-concepts.md#async-errors)).

## Error anatomy

```ts
class AppError<TDetails = unknown> extends Error {
  readonly statusCode: number;
  readonly code: string;                    // stable, machine-readable; "ERROR" for a bare AppError
  readonly isOperational: boolean;          // true by default
  readonly details?: TDetails;              // client-safe structured details -> "errors" in the body
  readonly extra: Record<string, unknown>;  // other option keys -> merged into the body
  readonly cause?: unknown;                 // original error; never sent
}
```

Two constructor forms:

```ts
new AppError({ message, statusCode, code?, details?, isOperational?, cause?, ...anyExtraKeys });
new AppError(message, statusCode, { code?, details?, isOperational?, cause? });
```

| Field | Goes to the client? |
|---|---|
| `message` | yes, for operational errors |
| `code` | only if `includeCode: true` (always in Problem Details) |
| `details` | yes, as `errors`, for operational errors |
| `extra` keys | yes, merged into the body, for operational errors |
| `cause`, `stack` | never (stack only when stacks are exposed for non-operational errors) |

Never put secrets, filesystem paths or internal ids in `message`, `details` or extra keys of an operational error.

`isAppError(value)` recognises errors created by any copy of Extruct (it checks a cross-bundle brand, not just `instanceof`),
which matters because the optional entry points can be separate bundles.

## Error classes

| Class | Status | Default `code` | Default message |
|---|---|---|---|
| `BadRequestError<TDetails>(message?, details?, extras?)` | 400 | `BAD_REQUEST` | The request could not be understood |
| `UnauthorizedError(message?, extras?)` | 401 | `UNAUTHORIZED` | Authentication is required |
| `ForbiddenError(message?, extras?)` | 403 | `FORBIDDEN` | You do not have permission to perform this action |
| `NotFoundError(message?, extras?)` | 404 | `NOT_FOUND` | Resource not found |
| `ConflictError(message?, extras?)` | 409 | `CONFLICT` | Resource already exists |
| `PayloadTooLargeError(message?, extras?)` | 413 | `PAYLOAD_TOO_LARGE` | The request body is too large |
| `UnsupportedMediaTypeError(message?, extras?)` | 415 | `UNSUPPORTED_MEDIA_TYPE` | Unsupported media type |
| `UnprocessableEntityError<TDetails>(message?, details?, extras?)` | 422 | `UNPROCESSABLE_ENTITY` | The request payload is invalid |
| `TooManyRequestsError(message?, { retryAfterSeconds?, code?, cause? })` | 429 | `TOO_MANY_REQUESTS` | Too many requests, please try again later |
| `InternalServerError(message?, extras?)` | 500 | `INTERNAL_SERVER_ERROR` | Internal server error (**non-operational**) |
| `ServiceUnavailableError(message?, extras?)` | 503 | `SERVICE_UNAVAILABLE` | Service temporarily unavailable |
| bare `AppError` | yours | `ERROR` | yours |

`extras` is `{ code?, cause? }` (and `retryAfterSeconds` for `TooManyRequestsError`). `retryAfterSeconds` is sent as the
`Retry-After` header (verified: `429` with `Retry-After: 30`).

Choosing a status: `400` malformed or invalid input; `401` not authenticated; `403` authenticated but not allowed; `404` resource (or
route) missing; `409` state conflict such as a duplicate; `422` well-formed but semantically unacceptable; `429` rate limited;
`503` a dependency is unavailable.

## Operational vs non-operational errors

| | Operational (`isOperational: true`) | Non-operational (`false`, or not an `AppError`) |
|---|---|---|
| Meaning | Expected condition: bad input, missing resource, auth failure | A bug or infrastructure failure |
| Message to client | The error's own message | Always `"Internal server error"` |
| `errors` / extra keys | Sent | **Never** sent |
| Logged | No | Yes, via `onUnexpectedError` (default `console.error`) |
| Examples | `NotFoundError`, `ConflictError`, validation failures | `InternalServerError`, `TypeError`, a driver exception |

Verified: `throw new InternalServerError("custom msg")` answers `{"success":false,"message":"Internal server error"}`, as does a
plain `throw new Error("db password=secret")`.

## The error handler

```ts
app.use(notFoundHandler);
app.use(errorHandler);                                  // defaults
// or
app.use(createErrorHandler({ includeCode: true, includeRequestId: true, exposeStack: false }));
```

What it does for each error, in order:

1. `resolveError(error)` converts it to an `AppError` ([converters](#third-party-errors)).
2. If it is non-operational, logs it (`onUnexpectedError`, default: `console.error("[METHOD path]", error)` without the query string).
3. If headers were already sent, defers to Express's default handler (`next(error)`), which closes the connection.
4. Sets `Retry-After` when `retryAfterSeconds` is a positive number.
5. Builds the body: `formatResponse` if given, else Problem Details if enabled, else the default body.

### Options

| Option | Default | Effect |
|---|---|---|
| `isProduction` | `NODE_ENV === "production"` | Passed to `formatResponse` context. |
| `exposeStack` | `true` only if `isProduction === false` or `NODE_ENV === "development"` | Adds `stack` for **non-operational** errors. |
| `includeCode` | `false` | Adds `code`. |
| `includeRequestId` | `false` | Adds `requestId` (needs `requestId()` middleware). |
| `problemDetails` | off | RFC 9457, see below. |
| `onUnexpectedError(error, request)` | `console.error("[METHOD path]", error)` | Called for non-operational errors. |
| `formatResponse(resolved, context)` | none | Full custom body (any object). Status and `Retry-After` are still applied by Extruct. |

An unset `NODE_ENV` does **not** expose stacks. `exposeStack: true` explicitly does.

## Response examples

All captured from a running app (`requestId` enabled where shown).

| Situation | Status | Body |
|---|---|---|
| `throw new NotFoundError("Order not found")` | 404 | `{"success":false,"message":"Order not found"}` |
| `BadRequestError("Invalid coupon", [{field,message}])` | 400 | `{"success":false,"message":"Invalid coupon","errors":[{"field":"coupon","message":"Expired"}]}` |
| `AppError({ ..., statusCode: 418, hint: "extra" })` | 418 | `{"success":false,"message":"Teapot","hint":"extra"}` |
| Unexpected `Error` | 500 | `{"success":false,"message":"Internal server error"}` |
| Unknown route `/missing?token=abc` | 404 | `{"success":false,"message":"Route GET /missing does not exist"}` |
| Malformed JSON body | 400 | `{"success":false,"message":"The request body contains malformed JSON"}` |
| Body over the limit | 413 | `{"success":false,"message":"The request body is too large"}` |
| `includeCode` + `includeRequestId` | 400 | `{"success":false,"message":"Invalid coupon","code":"COUPON_EXPIRED","errors":[...],"requestId":"38ce9c49-..."}` |
| `exposeStack: true`, unexpected `Error` | 500 | keys: `success`, `message`, `stack` |

Key order of the default body: `success`, `message`, `code`, `errors`, extra keys, `requestId`, `stack`.

## RFC 9457 Problem Details

```ts
app.use(createErrorHandler({ problemDetails: { typeBaseUri: "https://errors.example.com/" } }));
```

```http
HTTP/1.1 400 Bad Request
Content-Type: application/problem+json; charset=utf-8

{"type":"https://errors.example.com/coupon_expired","title":"Bad Request","status":400,"detail":"Invalid coupon",
 "code":"COUPON_EXPIRED","errors":[{"field":"coupon","message":"Expired"}],"requestId":"e6e99426-..."}
```

- `type` is `about:blank` without `typeBaseUri`; otherwise `typeBaseUri` + the lower-cased `code`.
- `title` is the standard HTTP status text; `detail` is the (safe) message; `code` is always included.
- `errors`, extra keys and `requestId` (when the middleware ran) are RFC 9457 extension members.
- Non-operational errors get `detail: "Internal server error"` and never include `errors`, extra keys or the message (verified; `code` and `requestId` are still present).

## Custom response bodies

`formatResponse` replaces the body entirely; Extruct still applies the status code and `Retry-After`.

```ts
app.use(createErrorHandler({
  formatResponse: (error, { defaultBody, request, isProduction }) => ({
    ok: false,
    error: { code: error.code, message: defaultBody.message, fields: defaultBody.errors, requestId: request.requestId },
  }),
}));
```

`context.defaultBody` is what Extruct would have sent (already safe for non-operational errors), so building from it keeps the
no-leak guarantee. Typing: `createErrorHandler<TBody>` types the returned body.

## Logging unexpected errors

```ts
import pino from "pino";
const logger = pino();

app.use(createErrorHandler({
  onUnexpectedError: (error, request) =>
    logger.error({ err: error, requestId: request.requestId, method: request.method, path: request.path }, "unhandled error"),
}));
```

Log only the path (`request.path`), not `originalUrl`: query strings can contain tokens. Some HTTP client errors embed request
headers; redact in this hook. Operational errors are not logged by Extruct (they are expected); log them yourself in a
`formatResponse` or a tiny middleware before the handler if you want an audit trail.

## Not found handler

```ts
app.use(notFoundHandler);                                           // 404, code ROUTE_NOT_FOUND
app.use(createNotFoundHandler({ statusCode: 404, message: (req) => `No such route: ${req.path}` }));
app.use(createNotFoundHandler({ handler: (req, res) => res.status(404).send("Not found") }));   // bypass the error pipeline
```

| Option | Default |
|---|---|
| `statusCode` | `404` |
| `message(request)` | `Route <METHOD> <path> does not exist` (path only, never the query string) |
| `handler(request, response)` | none; when set, it responds itself and nothing goes through `errorHandler` |

Mount it after all your routes and before `errorHandler`. It never leaks the query string (verified).

## Third-party errors

`resolveError` tries converters in this order and uses the first whose `test` matches:

| Order | Converter | Matches | Result |
|---|---|---|---|
| 1 | `app-error` | any `AppError` | itself |
| 2 | `jwt` | `TokenExpiredError`, `NotBeforeError`, `JsonWebTokenError` | `401` `TOKEN_EXPIRED` / `TOKEN_NOT_ACTIVE` / `INVALID_TOKEN` |
| 3 | `body-parser-syntax` | JSON parse failure (`entity.parse.failed`) | `400` `MALFORMED_JSON` |
| 4 | `body-parser-payload-too-large` | `entity.too.large` | `413` `PAYLOAD_TOO_LARGE`, message `The request body is too large` |
| 5 | **your converters** (registration order) | your `test` | yours |
| 6 | `http-error` | `status`/`statusCode` 400-499 (the `http-errors` convention) | same status; message kept unless `expose === false`; code from the table below |
| 7 | `fallback` | everything | `500` `InternalServerError`, original as `cause` |

The `http-error` converter maps: 400 `BAD_REQUEST`, 401 `UNAUTHORIZED`, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 405 `METHOD_NOT_ALLOWED`,
406 `NOT_ACCEPTABLE`, 408 `REQUEST_TIMEOUT`, 409 `CONFLICT`, 411 `LENGTH_REQUIRED`, 413 `PAYLOAD_TOO_LARGE`,
415 `UNSUPPORTED_MEDIA_TYPE`, 416 `RANGE_NOT_SATISFIABLE`, 422 `UNPROCESSABLE_ENTITY`, 429 `TOO_MANY_REQUESTS`; other 4xx get
`BAD_REQUEST`. If `expose` is `false`, the message becomes `"The request could not be processed"`. (Previously such errors
became a generic 500.)

When a converter returns a new error, the original is attached as `cause` automatically if you did not set one.

### Register your own

Register at startup, before serving traffic; the registry is process-wide. Prefer `defineErrorConverter`, whose `test` is a real
type guard so `convert` receives the narrowed type:

```ts
import { defineErrorConverter, registerErrorConverter, ConflictError } from "extruct";

class UniqueViolation extends Error { constructor(readonly constraint: string) { super("unique"); } }

registerErrorConverter(
  defineErrorConverter({
    name: "unique-violation",
    test: (error): error is UniqueViolation => error instanceof UniqueViolation,
    convert: (error) => new ConflictError(`Duplicate value for ${error.constraint}`, { code: "DUPLICATE", cause: error }),
  }),
);
```

Typical uses: map your ORM's "unique constraint" and "record not found" errors to `409` / `404`, map a payment provider's decline
to `402`/`422`, map `ZodError` to a `400` with `details`. Keep `test` strict (check a class or a code, not a message substring), because
a converter that matches too much hides real bugs as 4xx.

Converters registered through the public API run *before* the generic `http-error` and `fallback` converters but *after* the
built-in specific ones, so you cannot override `AppError`, JWT, malformed-JSON or too-large handling.

## Error code catalogue

Codes are stable identifiers meant for client logic. Messages may be improved between versions; codes will not.

| Code | Status | Raised by |
|---|---|---|
| `ERROR` | yours | bare `AppError` |
| `BAD_REQUEST` | 400 | `BadRequestError`; `http-error` converter |
| `VALIDATION_FAILED` | 400 | [`validate()`](./05-validation.md) |
| `MALFORMED_JSON` | 400 | malformed JSON body |
| `NESTING_TOO_DEEP` | 400 | request sanitizer beyond `maxDepth` |
| `UNAUTHORIZED` | 401 | `UnauthorizedError`, missing JWT, `sessionAuth`, `requireUser` |
| `INVALID_TOKEN` / `TOKEN_EXPIRED` / `TOKEN_NOT_ACTIVE` | 401 | JWT verification |
| `FORBIDDEN` | 403 | `ForbiddenError`, `authorize()` |
| `CSRF_TOKEN_INVALID` | 403 | [`csrf.protect`](./07-csrf.md) |
| `NOT_FOUND` | 404 | `NotFoundError` |
| `ROUTE_NOT_FOUND` | 404 | `notFoundHandler` |
| `METHOD_NOT_ALLOWED`, `NOT_ACCEPTABLE`, `REQUEST_TIMEOUT`, `LENGTH_REQUIRED`, `RANGE_NOT_SATISFIABLE` | 405 / 406 / 408 / 411 / 416 | `http-error` converter |
| `CONFLICT` | 409 | `ConflictError` |
| `PAYLOAD_TOO_LARGE` | 413 | oversized JSON/URL-encoded body; `PayloadTooLargeError` |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | `UnsupportedMediaTypeError` |
| `UNPROCESSABLE_ENTITY` | 422 | `UnprocessableEntityError` |
| `PASSWORD_TOO_LONG` | 422 | `hashPassword` over 72 bytes |
| `TOO_MANY_REQUESTS` | 429 | rate limiter, `TooManyRequestsError` |
| `INTERNAL_SERVER_ERROR` | 500 | `InternalServerError`, any unexpected error |
| `SERVICE_UNAVAILABLE` | 503 | `ServiceUnavailableError` |
| `RATE_LIMITER_UNAVAILABLE` | 503 | rate-limit store failure in `fail-closed` mode |
| `UPLOAD_FAILED` | 400 | generic Multer failure |
| `FILE_TOO_LARGE` | 413 | upload over `fileSize` |
| `TOO_MANY_FILES`, `UNEXPECTED_FILE_FIELD`, `MISSING_FILE` | 400 | upload |
| `INVALID_FILE_TYPE` | 415 | upload type/extension/signature/custom check |
| `TOO_MANY_PARTS`, `TOO_MANY_FIELDS`, `FIELD_NAME_TOO_LONG`, `FIELD_VALUE_TOO_LARGE`, `MALFORMED_MULTIPART` | 400 | upload |

`code` appears in the response body only when `includeCode: true` or Problem Details is used. Enable `includeCode` if clients
should branch on it.

## Handling errors on the client

```ts
const res = await fetch("/users", { method: "POST", body, headers });
if (!res.ok) {
  const err = await res.json();                       // { success: false, message, code?, errors?, requestId? }
  switch (err.code) {
    case "VALIDATION_FAILED": showFieldErrors(err.errors); break;           // [{ field?, message }]
    case "TOKEN_EXPIRED":     await refreshSession();       break;
    case "TOO_MANY_REQUESTS": scheduleRetry(Number(res.headers.get("Retry-After"))); break;
    default:                  toast(err.message, err.requestId);              // show the id to support
  }
}
```

## Testing errors

```ts
const res = await request(app).get("/orders/does-not-exist");
expect(res.status).toBe(404);
expect(res.body).toEqual({ success: false, message: "Order not found" });
```

For unexpected-error paths, pass `onUnexpectedError: () => {}` to keep test output quiet, and assert that the body never contains the
original message.

Next: [Rate limiting](./10-rate-limiting.md).
