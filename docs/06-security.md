# 6. Security

Why each default is what it is, and how to change it safely. Nothing here claims to make an application "secure" by itself:
these are defences in depth around code you still have to write carefully.

## Contents

- [Threat model at a glance](#threat-model-at-a-glance)
- [CORS](#cors)
- [Helmet and Content-Security-Policy](#helmet-and-content-security-policy)
- [Trust proxy](#trust-proxy)
- [Request sanitization](#request-sanitization)
- [Request parsing and limits](#request-parsing-and-limits)
- [HTTP parameter pollution](#http-parameter-pollution)
- [Cookies and sessions](#cookies-and-sessions)
- [CSRF](#csrf)
- [JWT](#jwt)
- [Passwords](#passwords)
- [OAuth and redirects](#oauth-and-redirects)
- [Error responses and logging](#error-responses-and-logging)
- [Rate limiting as a security control](#rate-limiting-as-a-security-control)
- [Middleware ordering that matters](#middleware-ordering-that-matters)
- [Hardening checklist](#hardening-checklist)
- [What Extruct does not protect against](#what-extruct-does-not-protect-against)

## Threat model at a glance

| Threat | Defence | Default | Configure |
|---|---|---|---|
| Any website calling your API with a user's cookies | CORS allowlist, `SameSite=Lax` cookies, [CSRF tokens](./07-csrf.md) | CORS off; `Lax` cookies | `cors`, `session.cookie`, `extruct/csrf` |
| Spoofed client IP (bypassing limits, poisoning logs) | `trust proxy` off unless set | off | `trustProxy` |
| Clickjacking, MIME sniffing, injected scripts | Helmet headers, API CSP | on | `helmet` |
| Oversized or malformed bodies | Body limit, uniform `413`/`400` | `100kb` | `bodyLimit`, `json`, `urlencoded` |
| Brute force and flooding | Global limiter; strict presets for login/register/reset | 100 / 15 min | `rateLimit`, `createRateLimiterPreset` |
| NoSQL operator injection / prototype pollution keys | Request sanitizer | off (opt-in) | `sanitize` |
| Parameter pollution | `hpp` | on | `hpp` |
| Session fixation and theft | Regenerated session ids, `HttpOnly`, `SameSite`, `Secure` in production | on | `session`, `loginSession` |
| Algorithm confusion, `alg: none` | HS256-only for secret keys, algorithms pinned | on | `verifyOptions.algorithms` |
| Password database leaks | bcrypt cost 12 | on | `hashPassword(plain, rounds)` |
| Account enumeration by timing | Dummy-hash comparison in `localStrategy` | on | n/a |
| Login CSRF in OAuth flows | OAuth `state` | on | `state: false` to opt out |
| Open redirects | `getSafeRedirect()` | helper | n/a |
| Information leaks in errors | Non-operational errors never expose messages; no query strings in logs | on | `exposeStack`, `onUnexpectedError` |
| Malicious uploads | Limits, MIME/extension/signature checks, random names | on when used | `createUpload` |

## CORS

**Default: CORS is not enabled.** No `Access-Control-*` headers are sent, so browsers only allow same-origin use. The previous
default (`origin: true, credentials: true`) reflected *any* origin with credentials allowed, which lets any website make
authenticated requests as your logged-in users.

```ts
// Explicit allowlist (strings and RegExps are matched by the `cors` package)
createApp({ cors: { origin: ["https://app.example.com", "https://admin.example.com"], credentials: true } });

// Dynamic validation, for example per-tenant domains
createApp({
  cors: {
    credentials: true,
    origin: (origin, callback) => {
      // `origin` is undefined for non-browser clients; decide explicitly
      void tenantOrigins.has(origin ?? "").then((ok) => callback(null, ok));
    },
  },
});

// Public, credential-free API
createApp({ cors: { origin: "*" } });

// CORS stays off
createApp({ cors: false });
```

Verified: with `origin: ["https://app.example.com"], credentials: true`, a request from `https://app.example.com` receives
`Access-Control-Allow-Origin: https://app.example.com` and `Access-Control-Allow-Credentials: true` (with `Vary: Origin`); a request
from `https://evil.com` receives no `Access-Control-Allow-Origin`.

`origin: true` or `"*"` **combined with** `credentials: true` throws at startup. A callback that returns `true` for everything is
still possible because it is explicit, but it recreates the vulnerability; do not do it.

Practical notes:

- CORS is enforced by browsers, not servers. It does not stop `curl`, scripts or other servers; use authentication for that.
- A browser sends a preflight `OPTIONS` request for non-simple requests (JSON bodies, `Authorization` or `X-CSRF-Token` headers).
  The `cors` package answers it; to restrict headers set `allowedHeaders`, and to read custom response headers (`X-Request-Id`,
  `RateLimit-*`) set `exposedHeaders`.
- Bearer-token APIs need no `credentials: true`: the browser attaches `Authorization` only because your JavaScript sets it.

## Helmet and Content-Security-Policy

Defaults are Helmet's, plus a CSP suited to JSON APIs (`default-src 'none'`, `frame-ancestors 'none'`, ...), and Helmet's own
`Cross-Origin-Resource-Policy: same-origin` (the previous default relaxed it to `cross-origin`). The full effective header
list is in [Configuration: helmet](./04-configuration.md#helmet).

If the same app **serves HTML**, the API CSP will block its scripts and styles. Choose one:

```ts
// 1. Your own policy for the whole app
createApp({ helmet: { contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"] } } } });

// 2. Keep the API policy globally and override per route (later headers replace earlier ones)
app.get("/", (_req, res) => {
  res.setHeader("Content-Security-Policy", "default-src 'self'");
  res.sendFile(indexHtml);
});

// 3. No CSP from Extruct. Only do this if you set one yourself: without CSP, any XSS bug is far more damaging.
createApp({ helmet: { contentSecurityPolicy: false } });
```

Passing a `helmet` object replaces Extruct's CSP override entirely (Helmet has no merge semantics we could rely on), so the
result is Helmet's own defaults plus what you set. To restore the pre-0.2 relaxed resource policy for a public asset API:

```ts
createApp({ helmet: { crossOriginResourcePolicy: { policy: "cross-origin" } } });
```

## Trust proxy

**Default: not set** (Express's `false`): `X-Forwarded-For`/`-Proto`/`-Host` are ignored. The previous default of `1` let any
client choose `req.ip` by sending a header when no proxy sat in front of the app, which bypasses IP-based rate limiting and
corrupts logs.

Verified: with no `trustProxy`, a request carrying `X-Forwarded-For: 9.9.9.9` reports `req.ip === "127.0.0.1"` (the socket);
with `trustProxy: 1` and `X-Forwarded-Proto: https` it reports `req.ip === "9.9.9.9"` and `req.secure === true`.

Set it deliberately and exactly:

| Deployment | Setting |
|---|---|
| Direct to the internet, no proxy | leave unset |
| One reverse proxy / load balancer / PaaS router in front | `trustProxy: 1` |
| CDN **and** a load balancer (two hops) | `trustProxy: 2` |
| Proxy on the same host (nginx, local sidecar) | `trustProxy: "loopback"` |
| Known proxy addresses | `trustProxy: ["10.0.0.0/8"]` or a function |

Verify rather than assume: temporarily expose `req.ip` and `req.secure` and send a request through your real stack with a
spoofed `X-Forwarded-For`. The number of hops depends on your infrastructure; this table gives the usual shapes, not guarantees
for a specific provider. Never use `trustProxy: true`: it trusts every hop, including the client's header.

Also needed behind a TLS-terminating proxy if you use `cookie.secure: true`; otherwise Express believes the connection is plain
HTTP and the cookie is never sent. The two failure modes are mirror images:

| Too few hops trusted | Too many hops trusted |
|---|---|
| Everyone shares the proxy's IP, so one limiter bucket for all users; `req.secure` is false behind TLS termination | Clients choose their own `req.ip` by sending a header, so limiter bypass and forged logs |

## Request sanitization

Opt-in: `createApp({ sanitize: true })` or `createSanitizeRequest(options)` on specific routes.

**What it does.** Removes keys that start with `$` (MongoDB-style operators such as `$ne`, `$gt`, `$where`) and `__proto__` from
`req.body` and `req.query`, at any depth, including inside arrays. With `removeDotted: true` it also removes keys containing `.`.
It assigns a sanitized *copy* (so it works on Express 5, where `req.query` is read-only), returns the original object untouched
when nothing had to be removed, and never logs key names or values; `onSanitize` receives key names only.

Verified result for `POST /?a[$ne]=1&ok=2` with a JSON body
`{ "email": { "$ne": null }, "file.txt": 1, "ok": true, "nested": { "$where": "x", "keep": 1 } }`:

```json
{ "body": { "email": {}, "file.txt": 1, "ok": true, "nested": { "keep": 1 } }, "query": { "a": {}, "ok": "2" } }
```

Note what remains: the *parent* object survives as `{}`. Always validate types afterwards (`body("email").isString()`), so an empty
object is rejected rather than treated as "no value".

```ts
import { createSanitizeRequest } from "extruct";

createApp({ sanitize: true });                                              // defaults

createApp({
  sanitize: {
    targets: ["body", "query"],        // "params" is not supported (resolved per route, after app-level middleware)
    removeDollarPrefixed: true,        // default
    removeDotted: false,               // default: "file.txt" is valid input
    maxDepth: 32,                      // deeper nesting is rejected with 400 NESTING_TOO_DEEP
    onSanitize: (event, req) => metrics.increment("request.sanitized", { target: event.target, path: event.path }),
  },
});

// Only on the routes that talk to a NoSQL database
router.post("/search", createSanitizeRequest({ removeDotted: true }), search);
```

`event` is `{ target: "body" | "query"; path: string; key: string }` where `path` is the dotted path of the *parent* (`"nested"`).
Verified: with `maxDepth: 3`, a body nested five levels deep answers `400` (`"The request is nested too deeply"`, code
`NESTING_TOO_DEEP`); with `removeDotted: true`, `{ "file.txt": 1, "ok": 1 }` becomes `{ "ok": 1 }`.

`sanitizeRequest` (the pre-configured export) is **deprecated**: it removes both `$`-prefixed and dotted keys. Use
`createSanitizeRequest()` and say what you want.

**What it does not do:** it does not protect against SQL injection, XSS, command injection, SSRF, path traversal, or mass
assignment, and it cannot know your data model. Validate every input with a schema ([Validation](./05-validation.md)), use
parameterised queries, and never build query objects from raw request data.

**Why opt-in:** it changes valid input. A JSON field named `"file.txt"` or `"$price"` is legitimate in many applications.
`params` are not sanitized because route params are resolved per route, after application-level middleware has run.

## Request parsing and limits

JSON and URL-encoded bodies default to `100kb` (`bodyLimit`). Too-large bodies answer `413 Payload Too Large` with the same JSON
error as every other failure; malformed JSON answers `400` (`MALFORMED_JSON`). Multipart uploads have their own limits
([File uploads](./11-file-uploads.md)). Your reverse proxy should enforce an upper bound too (for example nginx
`client_max_body_size`), because a body is received before any application check can run.

Node's HTTP server also has its own protections against slow clients (`headersTimeout`, `requestTimeout`, `keepAliveTimeout`).
`bootstrap()`/`startServer()` return the `http.Server`, so you can tune them:

```ts
const server = await bootstrap(app, { port: 3000 });
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
```

## HTTP parameter pollution

`hpp` is on by default: for `?a=1&a=2`, `req.query.a` is `"2"` (the last value), never an array. If you intentionally accept
arrays for a parameter, whitelist it (`createApp({ hpp: { whitelist: ["tags"] } })`); see
[Validation](./05-validation.md#query-strings-and-repeated-parameters).

## Cookies and sessions

`cookieParser` is opt-in. Sessions are `express-session` with these changes when you pass `session`:

- `secret` is **required** (string or array). In production it must be at least 32 characters or startup fails.
- `resave: false`, `saveUninitialized: false` unless you set them.
- Cookie defaults: `httpOnly: true`, `sameSite: "lax"`, `secure: true` in production, `maxAge` 24 hours. You can override any of
  them; `sameSite: "none"` without `secure: true` is rejected.
- In production without a `store`, a process warning (`EXTRUCT_MEMORY_SESSION_STORE`) is emitted.

> **Express's default in-memory session store is not for production.** It leaks memory, forgets all sessions on restart, and is
> not shared between instances. Use a real store (for example `connect-redis`, or a store for your database) via
> `session: { store }`. Extruct has no opinion on which and does not depend on any.

```ts
const app = createApp({
  trustProxy: 1,
  session: {
    secret: [process.env.SESSION_SECRET!, process.env.SESSION_SECRET_PREVIOUS!].filter(Boolean), // newest first: rotation
    store: yourProductionStore,
    name: "__Host-sid",                      // __Host- requires Secure, Path=/ and no Domain
    cookie: { maxAge: 60 * 60 * 1000 },      // idle/absolute lifetime of the cookie
    rolling: true,                           // refresh the cookie on activity
  },
});
```

Verified cookie from a development app after `loginSession()`:
`connect.sid=s%3A...; Path=/; Expires=...; HttpOnly; SameSite=Lax` (no `Secure` outside production). After `logoutSession(req, res)`
the response carries `connect.sid=; Path=/; Expires=Thu, 01 Jan 1970 ...`.

| Concern | How |
|---|---|
| Cookie expiry | `cookie.maxAge` (ms) or `cookie.expires`. |
| Server-side expiry | Your store's TTL (typically derived from `maxAge`). |
| Absolute session lifetime | Save `createdAt` in the session on login and reject old sessions in your own middleware. `rolling` only extends idle time. |
| **Regeneration** | `loginSession()` always regenerates the session id (prevents fixation). Call `regenerateSession(req)` after any privilege change. |
| **Invalidation** | `logoutSession(req, res)` destroys the server-side session and clears the cookie. "Log out everywhere" needs an index from user to session ids in your store; Extruct cannot do this generically. |
| Secret management | Environment variables or a secrets manager; never in source. Rotate by prepending a new secret to the array. |
| Custom cookie name | Pass the same `cookieName` (and `cookie` attributes) to `logoutSession`, or the browser keeps the old cookie. |

Absolute-lifetime guard as plain middleware:

```ts
const MAX_SESSION_AGE_MS = 12 * 60 * 60 * 1000;

app.use((req, _res, next) => {
  const createdAt = (req.session as { createdAt?: number } | undefined)?.createdAt;
  if (createdAt && Date.now() - createdAt > MAX_SESSION_AGE_MS) {
    return void req.session.destroy(() => next(new UnauthorizedError("Session expired")));
  }
  next();
});
// after loginSession(req, user):  (req.session as any).createdAt = Date.now();
```

## CSRF

Needed whenever the browser attaches credentials automatically (cookie or session authentication); not needed for APIs that read
an `Authorization: Bearer ...` header you set from JavaScript. `SameSite=Lax` (the default here) blocks most cross-site POSTs
but is not a complete defence. Full guide: [CSRF protection](./07-csrf.md).

## JWT

- `verifyToken`/`jwtAuth` accept **only `HS256`** for string/Buffer secrets unless you pass `verifyOptions.algorithms`.
  Pin algorithms for asymmetric keys too. `alg: none` is never accepted (verified: a token with `alg: none` answers `401
  Invalid authentication token`).
- Pass `issuer`, `audience` and `maxAge` in `verifyOptions` when you have them, and always sign with `expiresIn`.
- JWTs cannot be revoked before expiry; keep them short-lived or keep a denylist in your own store.
- Use a secret of at least 32 random bytes; keep JWT and session secrets independent.

See [Authentication](./08-authentication.md#jwt).

## Passwords

`hashPassword` uses bcrypt with cost **12** (floor 10, enforced) and **rejects passwords over 72 bytes**, because bcrypt silently
ignores everything past that, which would make different long passwords equal. Existing cost-10 hashes keep verifying.
`localStrategy` compares against a dummy hash for unknown users so response time does not reveal which accounts exist.

## OAuth and redirects

OAuth strategies enable `state` by default (login-CSRF protection; requires `express-session`). Pass `state: false` only if you
provide your own state handling. `successRedirect`/`failureRedirect` are fixed strings from your configuration. If you redirect
to a user-supplied target (`?returnTo=`), validate it:

```ts
import { getSafeRedirect } from "extruct";
res.redirect(getSafeRedirect(req.query.returnTo, "/dashboard"));   // only same-site relative paths pass
```

Verified: `getSafeRedirect("//evil.com")` and `getSafeRedirect("https://x.com")` return `"/"`; `"/dash?x=1"` is returned as-is;
non-strings return the fallback. It also rejects backslashes, control characters and targets over 2048 characters.

Extruct's default `serializeUser` stores the **whole user object** in the session. Provide `serializeUser`/`deserializeUser` that
store only an id and load the user per request, so the session holds no stale roles or sensitive fields.

## Error responses and logging

- Stack traces are included only when `isProduction` is explicitly `false`, `NODE_ENV === "development"`, or `exposeStack: true`.
  An unset `NODE_ENV` does **not** expose stacks.
- For non-operational errors the client always gets `"Internal server error"`; the message, details and extra fields are never sent.
  Verified: a handler that throws `new Error("db password=secret")` answers `{"success":false,"message":"Internal server error"}`.
- Extruct's own error log line contains method and path but never the query string (also true for the 404 message).
- Limits you must handle: `morgan`'s `combined`/`dev` formats log the full URL **including the query string**, so do not put
  secrets in query strings (or use a custom morgan format). The default unexpected-error log prints the error object; some HTTP
  client errors embed request headers, so supply `onUnexpectedError` to redact if you use such clients.
- Never log request bodies on auth routes.

## Rate limiting as a security control

The global limiter is a flood guard, not a brute-force guard. Add strict per-endpoint limiters for login, registration and
password reset, and decide consciously what happens if the store fails (`fail-closed` is the default). See
[Rate limiting](./10-rate-limiting.md).

## Middleware ordering that matters

Rate limiting before parsing; Helmet before everything that can respond; sessions before CSRF and Passport; CSRF after sessions and
before routes; `errorHandler` last. Add your own authentication after `createApp()` and before routes; mount rate limiters that
key on `req.user` after authentication. `createApp()` already encodes the first half of this
([pipeline](./03-core-concepts.md#the-pipeline)).

## Hardening checklist

- [ ] `NODE_ENV=production` in production.
- [ ] `trustProxy` equals your real hop count, verified with a spoofed `X-Forwarded-For`.
- [ ] CORS is an explicit allowlist (or off); credentials only with an allowlist.
- [ ] Sessions use a production store and a 32+ character secret from a secret manager; cookies are `Secure` over TLS.
- [ ] Cookie-authenticated state-changing routes are behind [CSRF protection](./07-csrf.md).
- [ ] Login, registration and password reset have their own rate limiters; the global limiter uses a shared store when you run
      more than one instance.
- [ ] Every route validates its input and reads it through `matchedData`.
- [ ] JWTs are short-lived, signed with `expiresIn`, verified with pinned algorithms, issuer and audience.
- [ ] Uploads are limited, type-checked, stored under random names and served as attachments from a non-public location.
- [ ] No secrets in query strings, logs or error messages; `onUnexpectedError` redacts where needed.
- [ ] Reverse proxy enforces body-size and timeout limits; TLS terminates there.
- [ ] `npm audit` and dependency updates run in CI.

## What Extruct does not protect against

- Broken authorization in your own routes (check ownership, not just authentication; use [`authorize`](./08-authentication.md#authorization)).
- SQL/NoSQL/command injection in code that builds queries from input.
- XSS in HTML you render, and unsafe handling of user-supplied URLs (SSRF, open redirects you do not route through `getSafeRedirect`).
- Distributed denial of service; use your CDN/WAF for volumetric attacks.
- Vulnerable dependencies; Extruct uses semver ranges and pins nothing beyond them.
- Compromised secrets; rotate them ([sessions](#cookies-and-sessions), [CSRF](./07-csrf.md#secrets-and-rotation)).

Next: [CSRF protection](./07-csrf.md).
