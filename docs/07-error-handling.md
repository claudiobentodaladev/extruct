# 7. Error handling

## Throwing errors

```ts
import { BadRequestError, NotFoundError, AppError } from "extruct";

throw new NotFoundError("Order not found");
throw new BadRequestError("Invalid coupon", [{ field: "coupon", message: "Expired" }]);   // details are typed: BadRequestError<TDetails>
throw new BadRequestError("Bad input", undefined, { code: "COUPON_EXPIRED", cause: originalError });
throw new AppError({ message: "Teapot", statusCode: 418, code: "TEAPOT", hint: "extra keys are merged into the body" });
```

| Class | Status | Default `code` |
|---|---|---|
| `BadRequestError` | 400 | `BAD_REQUEST` |
| `UnauthorizedError` | 401 | `UNAUTHORIZED` |
| `ForbiddenError` | 403 | `FORBIDDEN` |
| `NotFoundError` | 404 | `NOT_FOUND` |
| `ConflictError` | 409 | `CONFLICT` |
| `PayloadTooLargeError` | 413 | `PAYLOAD_TOO_LARGE` |
| `UnsupportedMediaTypeError` | 415 | `UNSUPPORTED_MEDIA_TYPE` |
| `UnprocessableEntityError` | 422 | `UNPROCESSABLE_ENTITY` |
| `TooManyRequestsError` | 429 | `TOO_MANY_REQUESTS` (`retryAfterSeconds` sets `Retry-After`) |
| `InternalServerError` | 500 | `INTERNAL_SERVER_ERROR` (non-operational) |
| `ServiceUnavailableError` | 503 | `SERVICE_UNAVAILABLE` |
| bare `AppError` | yours | `ERROR` |

Every error exposes `statusCode`, `code`, `isOperational`, `details`, `extra`, and the standard `cause`. `isAppError(x)` recognises
errors created by any copy of Extruct, which matters because the optional entry points are separate bundles.

## The error handler

```ts
app.use(notFoundHandler);
app.use(errorHandler);                                  // defaults
// or
app.use(createErrorHandler({ includeCode: true, includeRequestId: true, exposeStack: false }));
```

**Default body (unchanged from 0.1):** `{ "success": false, "message": "...", "errors": ..., ...extra }`.

| Option | Default | Effect |
|---|---|---|
| `isProduction` | `NODE_ENV === "production"` | Passed to `formatResponse`. |
| `exposeStack` | `true` only if `isProduction === false` or `NODE_ENV === "development"` | Adds `stack` for **non-operational** errors. |
| `includeCode` | `false` | Adds `code`. |
| `includeRequestId` | `false` | Adds `requestId` (needs `requestId()` middleware). |
| `problemDetails` | off | RFC 9457, see below. |
| `onUnexpectedError(error, request)` | `console.error("[METHOD path]", error)` | Called for non-operational errors. |
| `formatResponse(resolved, context)` | none | Full custom body (any object). Status and `Retry-After` are still applied by Extruct. |

Non-operational errors (anything unrecognised, `InternalServerError`, any `AppError` created with `isOperational: false`) are
answered with `"Internal server error"` and **no** details/extra fields, whatever message they carry.

### RFC 9457 Problem Details

```ts
app.use(createErrorHandler({ problemDetails: { typeBaseUri: "https://errors.example.com/" } }));
```

```http
HTTP/1.1 400 Bad Request
Content-Type: application/problem+json

{ "type": "https://errors.example.com/bad_request", "title": "Bad Request", "status": 400,
  "detail": "Invalid coupon", "code": "BAD_REQUEST", "errors": [...], "requestId": "..." }
```

`type` is `about:blank` without `typeBaseUri`. `code`, `errors`, extra keys and `requestId` are RFC 9457 extension members.

## Third-party errors

Converters run in this order: Extruct's specific ones (`AppError`, JWT, malformed JSON, body-too-large) -> converters you register
-> generic ones (`http-errors`-style 4xx errors, then the 500 fallback).

- Oversized bodies: `413`, message `The request body is too large`, code `PAYLOAD_TOO_LARGE`.
- Malformed JSON: `400`, code `MALFORMED_JSON`.
- Other 4xx errors from middleware that follow the `http-errors` convention (`status`/`statusCode` 400-499, `expose`), for example
  an unsupported charset: kept as a `4xx` with their message and a code derived from the status (previously a generic 500).
- Everything else: `500`, original kept as `cause`.

Register your own, preferably with a real type guard:

```ts
import { defineErrorConverter, registerErrorConverter, ConflictError } from "extruct";

class UniqueViolation extends Error { constructor(readonly constraint: string) { super("unique"); } }

registerErrorConverter(
  defineErrorConverter({
    name: "unique-violation",
    test: (error): error is UniqueViolation => error instanceof UniqueViolation,
    convert: (error) => new ConflictError(`Duplicate value for ${error.constraint}`, { code: "DUPLICATE", cause: error }),   // `error` is UniqueViolation
  }),
);
```

When a converter returns a new error, the original is attached as `cause` automatically if you did not set one.

## Validation errors

`validate(...chains)` forwards a `BadRequestError("The request payload is invalid")` with `details: [{ field, message }]`
and code `VALIDATION_FAILED`.

Next: [Rate limiting](./08-rate-limiting.md).
