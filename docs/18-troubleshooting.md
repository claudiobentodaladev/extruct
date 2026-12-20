# 18. Troubleshooting and FAQ

Symptom, cause, fix. Items marked *(reproduced)* were reproduced while writing these docs.

## Requests and routing

| Symptom | Cause | Fix |
|---|---|---|
| Request hangs, then an unhandled rejection appears *(reproduced)* | Express 4: async handler registered through `app.route()`, `router.route()` or a plain `express.Router()` is not wrapped | Use `createRouter()`, wrap with `asyncHandler(...)`, or move to Express 5 ([details](./03-core-concepts.md#what-is-not-wrapped-on-express-4)) |
| Every unknown URL returns the JSON 404 even for static files | `notFoundHandler` mounted before your static/other routes | Mount it after all routes |
| Errors come back as Express's HTML page | `errorHandler` missing, or mounted before routes | `app.use(errorHandler)` **last** |
| `Cannot set headers after they are sent` in logs | A handler wrote a response and then also threw | Return after responding; Extruct defers to Express when headers are already sent |
| `req.body` is `undefined` | Wrong `Content-Type` (for example `text/plain`) or `json: false` | Send `application/json`; check `json`/`urlencoded` options |
| `413` for a modest body | Default `bodyLimit` is `100kb` | Raise `bodyLimit` or `json: { limit }` deliberately, and raise the proxy limit too |
| `400` "malformed JSON" | Client sent invalid JSON (often a trailing comma or a wrong `Content-Type`) | Fix the client; code is `MALFORMED_JSON` |

## CORS and browsers

| Symptom | Cause | Fix |
|---|---|---|
| App refuses to start: `Unsafe CORS configuration` | `credentials: true` with `origin: true` or `"*"` | Use an explicit allowlist or an origin callback ([CORS](./06-security.md#cors)) |
| Browser: "No 'Access-Control-Allow-Origin' header" | CORS is off by default, or the origin is not in the allowlist | Enable `cors` with the exact origin (scheme + host + port) |
| Preflight fails for `Authorization` / `X-CSRF-Token` | Header not allowed | Set `allowedHeaders` or leave it unset so requested headers are reflected |
| Frontend cannot read `Retry-After` / `X-Request-Id` | Custom response headers are hidden from JS | `cors: { exposedHeaders: [...] }` |
| Cookies not sent from the SPA | Missing `credentials: "include"`, or cross-site cookie blocked | Same-site deployment, or `sameSite: "none"` + `secure: true` |
| Page assets blocked by CSP | Default CSP is for JSON APIs | Set your own `helmet.contentSecurityPolicy` ([Helmet](./06-security.md#helmet-and-content-security-policy)) |

## Rate limiting and proxies

| Symptom | Cause | Fix |
|---|---|---|
| Everyone gets `429` at once behind a proxy | `trustProxy` unset: all clients share the proxy's IP | Set `trustProxy` to the hop count ([guide](./06-security.md#trust-proxy)) |
| Attackers bypass limits by sending `X-Forwarded-For` | `trustProxy` too high or `true` | Use the exact hop count |
| Limits are N times higher with N instances | In-memory store is per process | Shared store ([guide](./10-rate-limiting.md#distributed-limiting)) |
| Limits reset on deploy | Same | Shared store |
| `503` `RATE_LIMITER_UNAVAILABLE` | Store (Redis) failed and mode is `fail-closed` | Fix the store; or choose `fail-open` deliberately |
| Health probes get `429` | Global limiter applies to health routes | `rateLimit.skip` for `/healthz` and `/readyz` |
| `express-rate-limit` prints validation warnings | Misconfiguration such as `X-Forwarded-For` with `trust proxy` off | Fix `trustProxy`; see the package's validation docs |

## Sessions and authentication

| Symptom | Cause | Fix |
|---|---|---|
| Startup error `session.secret is required` | `session` given without a secret | Load `SESSION_SECRET` from the environment |
| Startup error: secret must be at least 32 characters | Production secret too short | Use 32+ random characters |
| Startup error about `sameSite "none"` | `sameSite: "none"` without `secure: true` | Set `cookie.secure: true` (needs HTTPS) |
| Warning `EXTRUCT_MEMORY_SESSION_STORE` | No `store` in production | Configure a real session store |
| Session cookie never set in production | `secure: true` cookie but Express thinks the request is HTTP | Terminate TLS properly and set `trustProxy` |
| Logged out after every restart/deploy or on another instance | In-memory store | Shared store |
| Cookie still present after logout | Custom cookie name/attributes not passed | `logoutSession(req, res, { cookieName, cookie })` |
| `loginSession() requires express-session to be mounted first` | No `session` option | Add `session` to `createApp` |
| `401` "Missing authentication token" | No `Authorization: Bearer ...` header | Send it, or provide `getToken` |
| `401` `INVALID_TOKEN` for tokens you signed | Algorithm/secret mismatch (non-HS256, or key not the same) | Pin `verifyOptions.algorithms` to match how you sign |
| `request.user` has the wrong type | `Express.User` not merged | [Typing your user](./08-authentication.md#typing-your-user-once) |
| `PASSWORD_TOO_LONG` | More than 72 bytes (note: bytes, not characters) | Validate length first; bcrypt limit |
| OAuth callback fails with a state error | No session, or cookies not preserved between the two requests | Mount `session` before Passport; same-site cookie settings |

## CSRF

| Symptom | Cause | Fix |
|---|---|---|
| `500` `Cannot read properties of undefined (reading 'extruct.csrf')` *(reproduced)* | `cookieParser` not enabled | `createApp({ cookieParser: {} })` |
| `403` after logging in | Token was bound to the pre-login session *(reproduced)* | Fetch a new token after `loginSession` |
| `403` `CSRF_TOKEN_INVALID` for every request | Token header missing/misnamed, or cookie not sent | Send `X-CSRF-Token`; `credentials: "include"` |

More in [CSRF troubleshooting](./07-csrf.md#troubleshooting).

## Validation

| Symptom | Cause | Fix |
|---|---|---|
| Handler runs even though input is invalid *(reproduced)* | `checkSchema(...)` used without `validate(...)` | `...validate(...checkSchema(schema))` |
| Two errors for the same field | No `.bail()` | Add `.bail()` after the first validator |
| Sanitized query values are not in `req.query` on Express 5 *(reproduced)* | `req.query` is read-only there | Read `matchedData(req)` |
| Repeated query parameter arrives as a single value *(reproduced)* | `hpp` keeps the last value | `hpp: { whitelist: ["tags"] }` |
| `errors[].field` is missing | Failure had no field (`oneOf`) | Treat `field` as optional |
| Unexpected fields reach the handler | Validation ignores unknown fields | Read `matchedData(req)` or [reject unknown fields](./05-validation.md#rejecting-unknown-fields) |
| `{ "$ne": null }` became `{}` | `sanitize` removed the operator key | Validate type (`isString()`) so `{}` is rejected |

## Uploads

| Symptom | Cause | Fix |
|---|---|---|
| `Cannot find module 'multer'` | Optional peer not installed | `npm install multer` (+ `@types/multer`) |
| `415 INVALID_FILE_TYPE` with `reason: "signature"` for text/SVG | `verifySignature` rejects types with no built-in signature | Disable it for those types and validate in `verifyContent` |
| `413 FILE_TOO_LARGE` | Default `fileSize` is 5 MiB | Set `limits.fileSize`; also raise the proxy limit |
| `req.body` empty when validating | Validators ran before the upload middleware | Put the upload middleware first |
| Stray files on disk after handler errors | Extruct only cleans its own validation failures | Delete in your catch block; run a janitor |
| RangeError at startup about limits | `Infinity`/`0` limits | Use finite positive numbers |

## Lifecycle and deployment

| Symptom | Cause | Fix |
|---|---|---|
| Process exits with code 1 after an unhandled rejection | `bootstrap()` registers safety nets that exit on purpose | Fix the underlying bug; let the orchestrator restart |
| Container takes 10 s to stop | Open keep-alive connections hold `server.close()` until the force timeout | Lower `forceShutdownTimeoutMs`, tune keep-alive, or accept it |
| `SIGTERM` ignored in Docker | App started through `npm start` or a shell wrapper | `CMD ["node", "dist/server.js"]` |
| `loadEnv` values missing in ESM | Imports evaluated before `loadEnv()` | [`import "./env"` first](./12-responses-and-utilities.md#call-it-before-anything-reads-processenv) |
| dotenv prints a log line at startup | dotenv >= 17 default | `loadEnv({ quiet: true })` |
| Stack traces missing in development | `NODE_ENV` unset: stacks are not exposed | `NODE_ENV=development` or `exposeStack: true` |

## FAQ

**Do I have to use `createApp()`?** No. Every middleware and helper works with a plain `express()` app; you then own the ordering
([pipeline](./03-core-concepts.md#the-pipeline)) and, on Express 4, async-error handling.

**Can I use Extruct with Express 5 only?** Yes. Async wrapping is skipped automatically.

**Can I use a database/ORM?** Any. Extruct has no data layer; use [error converters](./09-error-handling.md#third-party-errors) to map its
errors.

**Where do I put my own middleware?** After `createApp()` and before your routes (authentication, CSRF, route-specific limiters).

**Can I replace the JSON shapes?** Yes: [`formatResponse`](./09-error-handling.md#custom-response-bodies) for errors; `sendSuccess` is
optional.

**Is `sendSuccess` required?** No. It is a convenience so success and error bodies match.

**How do I log client IPs?** Configure `trustProxy` correctly and use `req.ip` (morgan's `:remote-addr` follows it).

**How do I disable the global limiter on one route?** Use `skip` in `rateLimit`, or mount that route on a separate app/router before
the limiter (the limiter is part of `createApp`; `skip: (req) => req.path.startsWith("/public")` is the simplest).

**Does validation protect against SQL injection?** No. Use parameterised queries ([what validation does not do](./05-validation.md#what-validation-does-not-do)).

Next: [Migrating from 0.1](./19-migration.md).
