# 14. Complete API reference

Everything below is exported from `extruct` unless a subpath is given. Signatures are abbreviated to the parts you use; the
shipped `.d.ts` files are authoritative.

## Contents

- [Core](#core) · [Errors](#errors) · [Error handler and 404](#error-handler-and-not-found) · [Responses](#responses) · [Validation](#validation)
- [Environment](#environment-variables) · [Request middleware](#request-middleware) · [Rate limiting](#rate-limiting) · [Health](#health)
- [Auth](#auth) · [Passport](#passport) · [Server lifecycle](#server-lifecycle)
- [CSRF (`/csrf`)](#csrf) · [Uploads (`/upload`)](#uploads) · [OpenAPI (`/openapi`)](#openapi) · [Docs UI (`/docs`)](#docs-ui)

---

## Core

### `createApp(options?: CreateAppOptions): Express`
Builds an Express app with the pipeline in [Core concepts](./03-core-concepts.md) and patches it for async errors on Express 4.
Options: [Configuration](./04-configuration.md).

### `createRouter(...args): Router`
`express.Router()` with the same async-error handling on Express 4.

### `asyncHandler(fn): RequestHandler`
Wraps one async handler (Express 4); returns it unchanged on Express 5.

### `getExpressMajor(): 4 | 5`
Detects the installed Express major version from its API surface.

### `hardenSessionOptions(options, isProduction): SessionOptions`
The function `createApp` applies to `session`. Throws for a missing secret, a production secret under 32 characters, or `sameSite: "none"` without `secure`.

---

## Errors

```ts
class AppError<TDetails = unknown> extends Error {
  readonly statusCode: number; readonly code: string; readonly isOperational: boolean;
  readonly details?: TDetails; readonly extra: Record<string, unknown>; readonly cause?: unknown;
  constructor(options: AppErrorOptions<TDetails>);
  constructor(message: string, statusCode: number, options?: AppErrorExtras<TDetails>);
}
interface AppErrorExtras<TDetails> { code?: string; details?: TDetails; isOperational?: boolean; cause?: unknown }
function isAppError(value: unknown): value is AppError
```

Subclasses (see [Error handling](./07-error-handling.md)): `BadRequestError(message?, details?, extras?)`, `UnauthorizedError(message?, extras?)`, `ForbiddenError`,
`NotFoundError`, `ConflictError`, `UnprocessableEntityError(message?, details?, extras?)`, `PayloadTooLargeError`, `UnsupportedMediaTypeError`,
`TooManyRequestsError(message?, { retryAfterSeconds?, code?, cause? })`, `InternalServerError` (always non-operational), `ServiceUnavailableError`.

```ts
registerErrorConverter<TError extends Error>(converter: ErrorConverter<TError>): void
defineErrorConverter<TError extends Error>(c: { name: string; test: (e: unknown) => e is TError; convert: (e: TError) => AppError }): ErrorConverter<TError>
resolveError(error: Error): AppError      // what the handler uses; attaches `cause` when the converter did not
```

---

## Error handler and not found

```ts
createErrorHandler<TBody extends object = Record<string, unknown>>(options?: ErrorHandlerOptions<TBody>): ErrorRequestHandler
const errorHandler = createErrorHandler()
createNotFoundHandler(options?: { statusCode?: number; message?: (req) => string; handler?: (req, res) => void }): RequestHandler
const notFoundHandler = createNotFoundHandler()     // 404, code ROUTE_NOT_FOUND, message "Route GET /path does not exist"
```

Options of `createErrorHandler`: `isProduction`, `exposeStack`, `includeCode`, `includeRequestId`, `problemDetails`, `onUnexpectedError`, `formatResponse` (table in [Error handling](./07-error-handling.md#the-error-handler)).

---

## Responses

### `sendSuccess`

```ts
function sendSuccess<T>(response: Response, options: { status?: number; message: string; data?: T }): Response;
```

Always sends `{ success: true, message, data? }` - `status` defaults to
`HttpStatus.OK` (200); `data` is omitted from the JSON entirely when not
provided (not sent as `null`).

### `HttpStatus`

Named constants: `OK`, `CREATED`, `ACCEPTED`, `NO_CONTENT`, `BAD_REQUEST`,
`UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`,
`UNPROCESSABLE_ENTITY`, `PAYLOAD_TOO_LARGE`, `TOO_MANY_REQUESTS`,
`INTERNAL_SERVER_ERROR`, `SERVICE_UNAVAILABLE`.

---

## Validation

### `validate`

```ts
function validate(...chains: ValidationChain[]): RequestHandler[];
```

Built on [`express-validator`](https://express-validator.github.io/docs/),
which ships as a real dependency of this package. Returns an array you
spread directly into a route: the validator chains, plus one more middleware
that checks `validationResult()` and forwards a `BadRequestError` on
failure - removing the "check the result, format the errors" step every
project repeats.

```ts
import { validate, body, param, query } from "extruct";

router.post(
  "/users",
  ...validate(body("email").isEmail(), body("password").isLength({ min: 8 })),
  UserController.create,
);

router.get("/users/:id", ...validate(param("id").isUUID()), UserController.get);
```

On failure: a `BadRequestError` whose `message` is `"The request payload is
invalid"` and whose `details` is an array of `{ field, message }` - exactly
what shows up under `errors` in the response (see
[Response shape reference](#response-shape-reference)).

Also re-exported, unmodified, for building your own chains:
`body`, `param`, `query`, `header`, `cookie`, `checkSchema`, `matchedData`,
`oneOf`, plus the `ValidationChain` and `Schema` types. Anything you can do
with `express-validator` directly - custom `.custom()` validators,
sanitizers (`.trim()`, `.escape()`, ...), `.optional()`, conditional
validation - works exactly the same here.

---

## Environment variables

### `loadEnv`

```ts
function loadEnv(options?: LoadEnvOptions): void;

interface LoadEnvOptions extends DotenvConfigOptions { // native `dotenv` options (path, encoding, override, ...)
  required?: string[];
}
```

Wraps `dotenv.config()`. **Call it as the very first line of your
entrypoint**, before importing anything that reads `process.env` -
including `app.ts` if your `createApp()` options depend on env vars:

```ts
// server.ts
import { loadEnv } from "extruct";
loadEnv({ required: ["PORT", "JWT_SECRET"] });

import app from "./app"; // safe: env is loaded by the time this runs
```

`required` checks every listed variable and throws one error naming **all**
of the missing ones (not just the first) if any are absent - fail fast at
startup rather than hitting `undefined` deep inside a request handler. A
missing `.env` file itself is not an error unless you pass an explicit
`path` - env vars may be supplied another way (CI, Docker, the shell).

---

---

## Request middleware

```ts
requestId(options?: RequestIdOptions): RequestHandler          // sets req.requestId, res.locals.requestId and the response header
getRequestId(request): string | undefined

createSanitizeRequest(options?: SanitizeRequestOptions): RequestHandler
sanitizeRequest: RequestHandler                                // deprecated legacy variant (also strips dotted keys)
```

`createSanitizeRequest` returns the same object when nothing was removed, otherwise assigns a sanitized copy to `req.body`/`req.query`. It throws a `400` (`NESTING_TOO_DEEP`) beyond `maxDepth`.

---

## Rate limiting

```ts
createRateLimiter(options?: RateLimiterOptions): RequestHandler
createRateLimiterPreset(name: RateLimitPresetName, overrides?: RateLimiterOptions): RequestHandler
rateLimitPresets: { global, public, auth, login, register, passwordReset, sensitive }
userKeyGenerator<TUser>(getId: (user: TUser, req) => string | number | null | undefined, options?: { prefix?: string }): (req) => string
ipBasedKey(req): string
type RateLimitStore = import("express-rate-limit").Store
type RateLimitStoreFailureMode = "fail-closed" | "fail-open"
```

Details: [Rate limiting](./08-rate-limiting.md).

---

## Health

```ts
createHealthRouter(options?: HealthOptions): Router
interface HealthOptions { livenessPath?: string /* /healthz */; readinessPath?: string /* /readyz */; checks?: Record<string, () => unknown | Promise<unknown>>;
  timeoutMs?: number /* 3000 */; exposeDetails?: boolean /* false */; isReady?: () => boolean }
```

---

## Auth

```ts
hashPassword(plain: string, saltRounds = 12): Promise<string>      // RangeError if cost < 10; 422 AppError (PASSWORD_TOO_LONG) over 72 bytes
verifyPassword(plain: string, hash: string): Promise<boolean>
DEFAULT_SALT_ROUNDS = 12; BCRYPT_MAX_PASSWORD_BYTES = 72

signToken(payload, secret, options?: SignOptions): string
verifyToken<T = JwtPayload>(token, secret, options?: VerifyOptions): T       // HS256 only for string/Buffer secrets unless options.algorithms
DEFAULT_JWT_ALGORITHMS = ["HS256"]

jwtAuth<TPayload>(options: { secret; verifyOptions?; getToken? }): AuthMiddleware<TPayload>
jwtAuth<TPayload, TUser>(options: { secret; verifyOptions?; getToken?; resolveUser: (payload: TPayload, req) => TUser | Promise<TUser> }): AuthMiddleware<TUser>

loginSession<TUser>(req, user: TUser, options?: { key?: string }): Promise<void>       // regenerates the session id first
regenerateSession(req): Promise<void>
logoutSession(req, res?, options?: { cookieName?: string /* connect.sid */; cookie?: CookieOptions }): Promise<void>
sessionAuth<TUser = Express.User>(options?: { key?: string }): AuthMiddleware<TUser>

authorize<TUser = { role?: string; roles?: string[] }>(options?: { roles?: readonly string[]; getRoles?: (u: TUser) => readonly string[]; check?: (u: TUser, req) => boolean | Promise<boolean> }): RequestHandler

getUser<TUser>(req): TUser | undefined;  requireUser<TUser>(req): TUser;  isAuthenticated<TUser>(req): req is AuthenticatedRequest<TUser>
getSafeRedirect(target: unknown, fallback = "/"): string
type AuthMiddleware<TUser> = RequestHandler & { readonly __user?: TUser }
type AuthenticatedRequest<TUser = Express.User> = Request & { user: TUser }
```

---

## Passport

### `configurePassport`

```ts
interface ConfigurePassportOptions {
  strategies: Strategy[];
  serializeUser?: (user: Express.User, done: (error: unknown, id?: unknown) => void) => void;   // default: stores the whole user object
  deserializeUser?: (id: unknown, done: (error: unknown, user?: Express.User | false | null) => void) => void; // default: passes it through unchanged
  session?: boolean; // mount passport.session() too. Default: true (requires express-session already mounted)
}
function configurePassport(app: Express, options: ConfigurePassportOptions): void;
```

Registers your strategies, wires (de)serialization, and mounts
`passport.initialize()` (+ `passport.session()` unless `session: false`).
Normally you don't call this directly - pass the same options to
`createApp({ passport: {...} })` instead, which calls it for you in the
right order relative to the rest of the middleware stack.

The real `passport` singleton (and the `Strategy` type) are re-exported
directly for anything not covered by the helpers below.

### `localStrategy` / `localLoginHandler`

```ts
interface LocalAuthOptions<TRecord, TUser = TRecord> {
  usernameField?: string;   // default "email"
  passwordField?: string;   // default "password"
  findUser: (username: string) => Promise<TRecord | null | undefined>;
  getPasswordHash: (record: TRecord) => string;
  toPublicUser: (record: TRecord) => TUser; // REQUIRED - see "Security notes"
}
function localStrategy<TRecord, TUser>(options: LocalAuthOptions<TRecord, TUser>): Strategy;

interface LocalLoginOptions {
  establishSession?: boolean; // default true
  onSuccess?: (user: Express.User, request: Request, response: Response) => void | Promise<void>;
}
function localLoginHandler(options?: LocalLoginOptions): RequestHandler;
```

`localStrategy` builds a Passport `LocalStrategy` that verifies the password
with `bcrypt` automatically. `toPublicUser` is **required** - it's what
separates your internal record (which has the password hash) from what
actually becomes `request.user` and gets sent back to the client. See
[Security](./05-security.md) for why this is mandatory rather than
optional.

`localLoginHandler()` is a login route handler built on `passport.authenticate("local")`
that keeps failures flowing through the normal `UnauthorizedError` → JSON
error pipeline, instead of Passport's own default bare-text 401 response.
With `establishSession: false`, nothing touches the session - pair it with
`onSuccess` to issue a JWT instead:

```ts
router.post("/login", localLoginHandler({
  establishSession: false,
  onSuccess: (user, req, res) => sendSuccess(res, { message: "Logged in", data: { token: signToken({ sub: user.id }, secret) } }),
}));
```

### `oauth2Strategy` / `googleOAuthStrategy` / `githubOAuthStrategy`

```ts
function oauth2Strategy<TUser>(name: string, options: OAuth2AuthOptions<TUser>): OAuth2Strategy;
// options: { clientID, clientSecret, authorizationURL, tokenURL, callbackURL, state?, handleUser }  (state defaults to true)

function googleOAuthStrategy<TUser>(options: GoogleAuthOptions<TUser>): GoogleStrategy;
// options: { clientID, clientSecret, callbackURL, scope?, state?, handleUser }  (state defaults to true; needs express-session)

function githubOAuthStrategy<TUser>(options: GitHubAuthOptions<TUser>): GitHubStrategy;
// options: { clientID, clientSecret, callbackURL, scope?, state?, handleUser }  (state defaults to true; needs express-session)
```

`handleUser(accessToken, refreshToken, profile)` turns the verified
token/profile into your own user object (a DB lookup, or create-on-first-
login) - whatever it returns becomes `request.user`, same as `toPublicUser`
for the local strategy, so only put fields there that are safe to expose.

`googleOAuthStrategy`/`githubOAuthStrategy` are pre-configured convenience
wrappers around the same underlying pattern as `oauth2Strategy`, for the two
most common providers. Any other OAuth2 provider works through
`oauth2Strategy` directly with its specific `authorizationURL`/`tokenURL`.

### `mountOAuthRoutes`

```ts
interface OAuthRouteOptions {
  provider: string;              // must match the strategy's registered name ("google", "github", ...)
  scope?: string | string[];
  successRedirect?: string;
  failureRedirect?: string;
  session?: boolean;             // default true
  onSuccess?: (request: Request, response: Response) => void; // full control, e.g. issue a JWT instead
}
function mountOAuthRoutes(router: Router, options: OAuthRouteOptions): void;
```

Mounts the standard two-route OAuth2 dance so you don't write it by hand per
provider:

```ts
mountOAuthRoutes(router, { provider: "google", scope: ["profile", "email"], successRedirect: "/dashboard" });
// → GET /google              (redirects to the provider)
// → GET /google/callback     (handles the callback, then redirects/responds)
```

Without `onSuccess`/`successRedirect`, the callback responds with
`sendSuccess(response, { message: "Authenticated", data: request.user })`.

---

## Server lifecycle

### `bootstrap`

```ts
function bootstrap(app: Express, options: BootstrapOptions): Promise<Server>;

interface BootstrapOptions {
  port: number;
  host?: string;                                 // default "0.0.0.0"
  onBeforeStart?: () => Promise<void> | void;     // e.g. connect your database
  onShutdown?: () => Promise<void> | void;        // e.g. close your database connection
  forceShutdownTimeoutMs?: number;                // default 10_000
}
```

One call that: (1) `registerProcessSafetyNets()` - crashes loudly on
unhandled rejections/exceptions instead of continuing in a corrupted state;
(2) awaits `onBeforeStart`; (3) `startServer(app, options)` - starts
listening with graceful shutdown wired up.

On `SIGTERM`/`SIGINT`: logs the signal, stops accepting new connections,
runs `onShutdown`, then exits - or force-exits after
`forceShutdownTimeoutMs` if something hangs.

### `startServer` / `registerProcessSafetyNets`

Lower-level pieces `bootstrap` is built from, exported independently for
when you don't need a pre-start step:

```ts
registerProcessSafetyNets();
startServer(app, { port: 3000, onShutdown: () => db.disconnect() });
```

---

---

## CSRF

`import { createCsrfProtection } from "extruct/csrf"` (peer: `csrf-csrf`). Options and behaviour: [Security](./05-security.md#csrf-protection).

```ts
createCsrfProtection(options: CsrfProtectionOptions): { protect: RequestHandler; tokenHandler: RequestHandler;
  generateToken(req, res): string; validateRequest(req): boolean }
```

---

## Uploads

`import { createUpload, createDiskStorage } from "extruct/upload"` (peer: `multer`). Options, errors and guidance: [File uploads](./09-file-uploads.md).

```ts
createUpload(options?: UploadOptions): Uploader                  // single | array | fields | none | multer
createDiskStorage(options: { destination: string | ((req, file) => string); extension?: (file) => string }): StorageEngine
getUploadedFiles(req): UploadedFile[]
mapMulterError(error, limits?): Error | undefined
sanitizeFilename(name: string, maxLength = 100): string
detectMimeType(head: Uint8Array): string | undefined;  readHead(path, length = 16): Promise<Uint8Array>
class UploadError / FileTooLargeError / TooManyFilesError / UnexpectedFileFieldError / InvalidFileTypeError / MissingFileError
```

---

## OpenAPI

`import { createOpenApiSpec, ... } from "extruct/openapi"` (no dependencies). See [OpenAPI](./11-openapi.md).

```ts
createOpenApiSpec(options: OpenApiSpecOptions): OpenApiDocument
securitySchemes.bearerAuth() | .cookieAuth() | .apiKeyHeader()
errorResponses(...statuses: number[]): Record<string, { $ref: string }>
jsonBody(schema, { required?, description? }) | jsonResponse(description, schema) | multipartBody(fileFields, extraProperties?, { required? })
toOpenApiPath(expressPath: string): string
errorResponseSchema, problemDetailsSchema
```

---

## Docs UI

`import { createDocsRouter } from "extruct/docs"`. Options: [OpenAPI](./11-openapi.md#interactive-api-explorer).

```ts
createDocsRouter(options: DocsOptions): Router
renderScalarPage(context: { title: string; specUrl: string }, scalar?: DocsOptions["scalar"]): string
SCALAR_VERSION, SCALAR_CDN_URL, SCALAR_INTEGRITY, DEFAULT_DOCS_CSP
```

---

## Response shape reference

**Success:** `{ "success": true, "message": "...", "data": ... }`

**Error (default):** `{ "success": false, "message": "...", "errors"?: ..., ...extra, "code"?: ..., "requestId"?: ..., "stack"?: ... }`
(`code`/`requestId` only when enabled; `stack` only for non-operational errors and only when stacks are exposed).

**Error (`problemDetails`):** `application/problem+json` with `type`, `title`, `status`, `detail`, `code`, optional `errors`, `requestId`.
