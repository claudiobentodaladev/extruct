# 20. Complete API reference

Everything below is exported from `extruct` unless a subpath is given. Signatures are abbreviated to the parts you use; the shipped
`.d.ts` files are authoritative.

## Contents

- [Core](#core) · [Validation](#validation) · [Errors](#errors) · [Error handler and 404](#error-handler-and-not-found) · [Responses](#responses)
- [Environment](#environment-variables) · [Request middleware](#request-middleware) · [Rate limiting](#rate-limiting) · [Health](#health)
- [Auth](#auth) · [Passport](#passport) · [Server lifecycle](#server-lifecycle)
- [CSRF (`extruct/csrf`)](#csrf) · [Uploads (`extruct/upload`)](#uploads)
- [Response shape reference](#response-shape-reference) · [Global type augmentation](#global-type-augmentation)

---

## Core

### `createApp(options?: CreateAppOptions): Express`
Builds an Express app with the pipeline in [Core concepts](./03-core-concepts.md#the-pipeline) and patches it for async errors on
Express 4. Options: [Configuration](./04-configuration.md).

```ts
interface CreateAppOptions {
  cors?: CorsOptions | false;
  helmet?: HelmetOptions | false;
  json?: OptionsJson | false;
  urlencoded?: OptionsUrlencoded | false;
  bodyLimit?: string | number;                       // default "100kb"
  cookieParser?: { secret?: string | string[]; options?: CookieParseOptions } | false;
  session?: SessionOptions | false;
  hpp?: HppOptions | false;
  compression?: CompressionOptions | false;
  rateLimit?: RateLimiterOptions | false;
  morgan?: MorganFormat | false;
  sanitize?: boolean | SanitizeRequestOptions;
  trustProxy?: TrustProxySetting;
  requestId?: boolean | RequestIdOptions;
  isProduction?: boolean;
  passport?: ConfigurePassportOptions;
}
type TrustProxySetting = boolean | number | string | string[] | ((ip: string, hopIndex: number) => boolean);
```

### `createRouter(...args): Router`
`express.Router(options?)` with the same async-error handling on Express 4. Accepts the native router options (`mergeParams`,
`caseSensitive`, `strict`).

### `asyncHandler(fn): RequestHandler`
Wraps one async handler (Express 4); returns it unchanged on Express 5. Use for `app.route()`/`router.route()` chains.

### `getExpressMajor(): 4 | 5`
Detects the installed Express major version from its API surface.

### `hardenSessionOptions(options, isProduction)`
`(options: SessionOptions, isProduction: boolean) => SessionOptions`. The function `createApp` applies to `session`. Throws for a
missing secret, a production secret under 32 characters, or `sameSite: "none"` without `secure`; emits the
`EXTRUCT_MEMORY_SESSION_STORE` warning in production without a store. Defaults: `resave: false`, `saveUninitialized: false`, cookie
`{ httpOnly: true, sameSite: "lax", secure: isProduction, maxAge: 24h }`, overridable.

---

## Validation

Guide: [Validation](./05-validation.md).

```ts
function validate(...chains: ValidationChain[]): RequestHandler[];
interface ValidationErrorDetail { field: string | undefined; message: string }
```

Returns the chains plus a final middleware that forwards `new BadRequestError("The request payload is invalid", details,
{ code: "VALIDATION_FAILED" })` when any chain failed.

Re-exported from `express-validator`, unmodified: `body`, `param`, `query`, `header`, `cookie`, `checkSchema`, `matchedData`, `oneOf`,
and the types `ValidationChain`, `Schema`. `checkSchema(...)` must be wrapped in `validate(...)`.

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
interface AppErrorOptions<TDetails> extends AppErrorExtras<TDetails> { message: string; statusCode: number; [key: string]: unknown }
function isAppError(value: unknown): value is AppError
const APP_ERROR_BRAND: unique symbol       // Symbol.for("extruct.AppError")
```

Subclasses (table of statuses, codes and default messages in [Error handling](./09-error-handling.md#error-classes)):
`BadRequestError(message?, details?, extras?)`, `UnauthorizedError(message?, extras?)`, `ForbiddenError`, `NotFoundError`,
`ConflictError`, `UnprocessableEntityError(message?, details?, extras?)`, `PayloadTooLargeError`, `UnsupportedMediaTypeError`,
`TooManyRequestsError(message?, { retryAfterSeconds?, code?, cause? })`, `InternalServerError` (always non-operational),
`ServiceUnavailableError`. `extras` is `{ code?, cause? }`.

```ts
registerErrorConverter<TError extends Error>(converter: ErrorConverter<TError>): void
defineErrorConverter<TError extends Error>(c: { name: string; test: (e: unknown) => e is TError; convert: (e: TError) => AppError }): ErrorConverter<TError>
resolveError(error: Error): AppError      // what the handler uses; attaches `cause` when the converter did not
interface ErrorConverter<TError extends Error = Error> { name: string; test(error: unknown): boolean; convert(error: TError): AppError }
```

---

## Error handler and not found

```ts
createErrorHandler<TBody extends object = Record<string, unknown>>(options?: ErrorHandlerOptions<TBody>): ErrorRequestHandler
const errorHandler = createErrorHandler()

createNotFoundHandler(options?: NotFoundHandlerOptions): RequestHandler
const notFoundHandler = createNotFoundHandler()     // 404, code ROUTE_NOT_FOUND, message "Route GET /path does not exist"
interface NotFoundHandlerOptions { statusCode?: number; message?: (req) => string; handler?: (req, res) => void }
```

```ts
interface ErrorHandlerOptions<TBody> {
  isProduction?: boolean; exposeStack?: boolean; includeCode?: boolean; includeRequestId?: boolean;
  problemDetails?: boolean | { typeBaseUri?: string };
  onUnexpectedError?: (error: Error, request: Request) => void;
  formatResponse?: (resolved: AppError, context: ErrorFormatContext) => TBody;
}
interface ErrorFormatContext { error: Error; request: Request; isProduction: boolean; defaultBody: Record<string, unknown> }
```

Option semantics: [Error handling](./09-error-handling.md#the-error-handler).

---

## Responses

```ts
function sendSuccess<T>(response: Response, options: { status?: number; message: string; data?: T }): Response;
const HttpStatus: { OK: 200; CREATED: 201; ACCEPTED: 202; NO_CONTENT: 204; BAD_REQUEST: 400; UNAUTHORIZED: 401; FORBIDDEN: 403;
  NOT_FOUND: 404; CONFLICT: 409; UNPROCESSABLE_ENTITY: 422; PAYLOAD_TOO_LARGE: 413; UNSUPPORTED_MEDIA_TYPE: 415;
  TOO_MANY_REQUESTS: 429; INTERNAL_SERVER_ERROR: 500; SERVICE_UNAVAILABLE: 503 }
type HttpStatusCode = (typeof HttpStatus)[keyof typeof HttpStatus]
```

`sendSuccess` sends `{ success: true, message, data? }`; `data` is omitted when `undefined`. Guide:
[Responses](./12-responses-and-utilities.md#sendsuccess).

---

## Environment variables

```ts
function loadEnv(options?: LoadEnvOptions): void;
interface LoadEnvOptions extends DotenvConfigOptions { required?: string[] }
```

Wraps `dotenv.config()`. A missing `.env` is not an error unless `path` is given. `required` throws once, naming every missing or empty
variable. Guide: [Environment](./12-responses-and-utilities.md#environment-variables).

---

## Request middleware

```ts
requestId(options?: RequestIdOptions): RequestHandler          // sets req.requestId, res.locals.requestId and the response header
getRequestId(request): string | undefined
interface RequestIdOptions { header?: string; trustIncoming?: boolean; generate?: () => string; validate?: (id: string) => boolean; setResponseHeader?: boolean }

createSanitizeRequest(options?: SanitizeRequestOptions): RequestHandler
sanitizeRequest: RequestHandler                                // deprecated legacy variant (also strips dotted keys)
interface SanitizeRequestOptions { targets?: readonly ("body" | "query")[]; removeDollarPrefixed?: boolean; removeDotted?: boolean;
  maxDepth?: number; onSanitize?: (event: SanitizeEvent, request: Request) => void }
interface SanitizeEvent { target: "body" | "query"; path: string; key: string }
```

`createSanitizeRequest` returns the same object when nothing was removed, otherwise assigns a sanitized copy to `req.body`/`req.query`.
It throws a `400` (`NESTING_TOO_DEEP`) beyond `maxDepth`. Guides: [Request IDs](./12-responses-and-utilities.md#request-ids),
[Sanitization](./06-security.md#request-sanitization).

---

## Rate limiting

```ts
createRateLimiter(options?: RateLimiterOptions): RequestHandler
createRateLimiterPreset(name: RateLimitPresetName, overrides?: RateLimiterOptions): RequestHandler
rateLimitPresets: { global, public, auth, login, register, passwordReset, sensitive }
type RateLimitPresetName = keyof typeof rateLimitPresets
userKeyGenerator<TUser>(getId: (user: TUser, req) => string | number | null | undefined, options?: { prefix?: string }): (req) => string
ipBasedKey(req): string
type RateLimitStore = import("express-rate-limit").Store
type RateLimitStoreFailureMode = "fail-closed" | "fail-open"
interface RateLimiterOptions extends Partial<Omit<Options, "message" | "statusCode" | "passOnStoreError" | "handler">> {
  message?: string; handler?: Options["handler"]; onStoreError?: RateLimitStoreFailureMode }
```

Details: [Rate limiting](./10-rate-limiting.md).

---

## Health

```ts
createHealthRouter(options?: HealthOptions): Router
interface HealthOptions { livenessPath?: string /* /healthz */; readinessPath?: string /* /readyz */;
  checks?: Record<string, () => unknown | Promise<unknown>>; timeoutMs?: number /* 3000 */; exposeDetails?: boolean /* false */;
  isReady?: () => boolean }
type HealthCheck = () => unknown | Promise<unknown>
type HealthResult = { name: string; status: "up" | "down" }
```

Details: [Health checks](./13-health-and-lifecycle.md#health-checks).

---

## Auth

```ts
hashPassword(plain: string, saltRounds = 12): Promise<string>      // RangeError if cost < 10 or > 31; 422 AppError (PASSWORD_TOO_LONG) over 72 bytes
verifyPassword(plain: string, hash: string): Promise<boolean>
DEFAULT_SALT_ROUNDS = 12; BCRYPT_MAX_PASSWORD_BYTES = 72

signToken(payload: string | object | Buffer, secret: Secret, options?: SignOptions): string
verifyToken<T = JwtPayload>(token, secret, options?: VerifyOptions): T       // HS256 only for string/Buffer secrets unless options.algorithms
DEFAULT_JWT_ALGORITHMS = ["HS256"]

jwtAuth<TPayload>(options: { secret; verifyOptions?; getToken? }): AuthMiddleware<TPayload>
jwtAuth<TPayload, TUser>(options: { secret; verifyOptions?; getToken?; resolveUser: (payload: TPayload, req) => TUser | Promise<TUser> }): AuthMiddleware<TUser>

loginSession<TUser>(req, user: TUser, options?: { key?: string }): Promise<void>       // regenerates the session id first
regenerateSession(req): Promise<void>
logoutSession(req, res?, options?: { cookieName?: string /* connect.sid */; cookie?: CookieOptions }): Promise<void>
sessionAuth<TUser = Express.User>(options?: { key?: string }): AuthMiddleware<TUser>

authorize<TUser = RoleCarrier>(options?: { roles?: readonly string[]; getRoles?: (u: TUser) => readonly string[]; check?: (u: TUser, req) => boolean | Promise<boolean> }): RequestHandler

getUser<TUser>(req): TUser | undefined;  requireUser<TUser>(req): TUser;  isAuthenticated<TUser>(req): req is AuthenticatedRequest<TUser>
getSafeRedirect(target: unknown, fallback = "/"): string
type AuthMiddleware<TUser> = RequestHandler & { readonly __user?: TUser }
type AuthenticatedRequest<TUser = Express.User> = Request & { user: TUser }
interface RoleCarrier { role?: string; roles?: string[] }
```

Guide: [Authentication and authorization](./08-authentication.md).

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

Registers your strategies, wires (de)serialization, and mounts `passport.initialize()` (+ `passport.session()` unless
`session: false`). Normally you do not call this directly: pass the same options to `createApp({ passport: {...} })`. The real
`passport` singleton and the `Strategy` type are re-exported for anything not covered.

### `localStrategy` / `localLoginHandler`

```ts
interface LocalAuthOptions<TRecord, TUser = TRecord> {
  usernameField?: string;   // default "email"
  passwordField?: string;   // default "password"
  findUser: (username: string) => Promise<TRecord | null | undefined>;
  getPasswordHash: (record: TRecord) => string;
  toPublicUser: (record: TRecord) => TUser; // REQUIRED
}
function localStrategy<TRecord, TUser>(options: LocalAuthOptions<TRecord, TUser>): Strategy;

interface LocalLoginOptions {
  establishSession?: boolean; // default true
  onSuccess?: (user: Express.User, request: Request, response: Response) => void | Promise<void>;
}
function localLoginHandler(options?: LocalLoginOptions): RequestHandler;
```

`localStrategy` verifies the password with bcrypt and compares against a dummy hash for unknown users. `toPublicUser` is what becomes
`request.user`. `localLoginHandler()` runs `passport.authenticate("local")` and keeps failures in the JSON error pipeline (`401`
`Invalid credentials`); on success it answers `sendSuccess(res, { message: "Logged in", data: user })` unless `onSuccess` is given.

### `oauth2Strategy` / `googleOAuthStrategy` / `githubOAuthStrategy`

```ts
function oauth2Strategy<TUser>(name: string, options: OAuth2AuthOptions<TUser>): OAuth2Strategy;
// options: { clientID, clientSecret, authorizationURL, tokenURL, callbackURL, state?, handleUser(accessToken, refreshToken, profile) } (state defaults to true)

function googleOAuthStrategy<TUser>(options: GoogleAuthOptions<TUser>): GoogleStrategy;
// options: { clientID, clientSecret, callbackURL, scope?, state?, handleUser }  (state defaults to true; needs express-session)

function githubOAuthStrategy<TUser>(options: GitHubAuthOptions<TUser>): GitHubStrategy;
// options: { clientID, clientSecret, callbackURL, scope?, state?, handleUser }  (state defaults to true; needs express-session)
```

`handleUser(...)` returns your user object, which becomes `request.user`. `OAuth2AuthOptions` also accepts the other native
`passport-oauth2` strategy options (except `customHeaders`).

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

Mounts `GET /<provider>` and `GET /<provider>/callback`. Without `onSuccess`/`successRedirect`, the callback responds
`sendSuccess(response, { message: "Authenticated", data: request.user })`.

---

## Server lifecycle

```ts
function bootstrap(app: Express, options: BootstrapOptions): Promise<Server>;
interface StartServerOptions { port: number; host?: string /* "0.0.0.0" */; onShutdown?: () => Promise<void> | void; forceShutdownTimeoutMs?: number /* 10_000 */ }
interface BootstrapOptions extends StartServerOptions { onBeforeStart?: () => Promise<void> | void }
function startServer(app: Express, options: StartServerOptions): Server;       // listen + SIGTERM/SIGINT graceful shutdown
function registerProcessSafetyNets(): void;                                    // exit(1) on unhandledRejection / uncaughtException
```

Guide: [Server lifecycle](./13-health-and-lifecycle.md#server-lifecycle).

---

## CSRF

`import { createCsrfProtection } from "extruct/csrf"` (peer: `csrf-csrf`). Options and behaviour: [CSRF protection](./07-csrf.md).

```ts
createCsrfProtection(options: CsrfProtectionOptions): CsrfProtection
interface CsrfProtectionOptions {
  secret: string | readonly string[] | ((request?: Request) => string | string[]);
  getSessionIdentifier?: (request: Request) => string;          // default req.session.id
  cookieName?: string;                                          // "__Host-extruct.csrf" in production, else "extruct.csrf"
  cookieOptions?: Omit<CookieOptions, "signed">;                // { httpOnly: true, sameSite: "lax", secure: isProduction, path: "/" }
  ignoredMethods?: ("GET" | "HEAD" | "PATCH" | "PUT" | "POST" | "DELETE" | "CONNECT" | "OPTIONS" | "TRACE")[];   // GET, HEAD, OPTIONS
  getToken?: (request: Request) => string | null | undefined;   // X-CSRF-Token header, then body._csrf
  skip?: (request: Request) => boolean;
  skipBearerRequests?: boolean;                                 // false
  isProduction?: boolean;
}
interface CsrfProtection { protect: RequestHandler; tokenHandler: RequestHandler;
  generateToken(req, res): string; validateRequest(req): boolean }
```

---

## Uploads

`import { createUpload, createDiskStorage } from "extruct/upload"` (peer: `multer`). Options, errors and guidance:
[File uploads](./11-file-uploads.md).

```ts
createUpload(options?: UploadOptions): Uploader                  // single | array | fields | none | multer
createDiskStorage(options: { destination: string | ((req, file) => string); extension?: (file) => string }): StorageEngine
getUploadedFiles(req): UploadedFile[]
mapMulterError(error, limits?): Error | undefined
sanitizeFilename(name: string, maxLength = 100): string
detectMimeType(head: Uint8Array): string | undefined;  readHead(path, length = 16): Promise<Uint8Array>;  SIGNATURE_BYTES = 16
safeField(field: unknown): string | undefined                     // truncates to 100 chars
class UploadError / FileTooLargeError / TooManyFilesError / UnexpectedFileFieldError / InvalidFileTypeError / MissingFileError
```

```ts
interface UploadOptions {
  storage?: StorageEngine; limits?: UploadLimits;
  allowedMimeTypes?: readonly string[]; allowedExtensions?: readonly string[];
  fileFilter?: (request: Request, file: Pick<UploadedFile, "fieldname" | "originalname" | "mimetype" | "encoding">) => boolean | Promise<boolean>;
  verifySignature?: boolean; verifyContent?: (file: UploadedFile, request: Request) => boolean | Promise<boolean>;
  cleanupOnError?: boolean;
}
interface UploadLimits { fileSize?: number; files?: number; fields?: number; fieldSize?: number; fieldNameSize?: number; parts?: number }
interface Uploader {
  single(field: string, options?: { required?: boolean }): RequestHandler;
  array(field: string, maxCount?: number, options?: { required?: boolean }): RequestHandler;
  fields(fields: readonly { name: string; maxCount?: number }[], options?: { required?: boolean | readonly string[] }): RequestHandler;
  none(): RequestHandler;
  readonly multer: Multer;
}
interface UploadErrorDetails { field?: string; limit?: number; reason?: "mime-type" | "extension" | "signature" | "custom" }
type UploadedFile = Express.Multer.File
```

Also re-exported as types: `Multer`, `StorageEngine`.

---

## Response shape reference

**Success:** `{ "success": true, "message": "...", "data": ... }`

**Error (default):** `{ "success": false, "message": "...", "errors"?: ..., ...extra, "code"?: ..., "requestId"?: ..., "stack"?: ... }`
(`code`/`requestId` only when enabled; `stack` only for non-operational errors and only when stacks are exposed).

**Error (`problemDetails`):** `application/problem+json` with `type`, `title`, `status`, `detail`, `code`, optional `errors`, `requestId`.

**Validation failure:** an error of the default shape with `message: "The request payload is invalid"` and
`errors: [{ field?, message }]` (code `VALIDATION_FAILED`).

---

## Global type augmentation

Extruct adds one optional member to Express's `Request`:

```ts
declare global { namespace Express { interface Request { requestId?: string } } }
```

It declares neither `Express.User` nor `SessionData`; see [TypeScript](./14-typescript.md).

Back to the [documentation index](./README.md).
