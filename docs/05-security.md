# 5. Security

Why each default is what it is, and how to change it safely. Nothing here claims to make an application "secure" by
itself: these are defences in depth around code you still have to write carefully.

## CORS

**Default: CORS is not enabled.** No `Access-Control-*` headers are sent, so browsers only allow same-origin use. The
previous default (`origin: true, credentials: true`) reflected *any* origin with credentials allowed, which lets any
website make authenticated requests as your logged-in users.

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

`origin: true` or `"*"` **combined with** `credentials: true` throws at startup. A callback that returns `true` for
everything is still possible because it is explicit, but it recreates the vulnerability; do not do it.

## Helmet and Content-Security-Policy

Defaults are Helmet's, plus a CSP suited to JSON APIs (`default-src 'none'`, `frame-ancestors 'none'`, ...), and
Helmet's own `Cross-Origin-Resource-Policy: same-origin` (the previous default relaxed it to `cross-origin`).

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

Passing a `helmet` object replaces the default entirely (including the API CSP), by design: Helmet has no merge semantics
we could rely on.

## Trust proxy

**Default: not set** (Express's `false`): `X-Forwarded-For`/`-Proto`/`-Host` are ignored. The previous default of `1`
let any client choose `req.ip` by sending a header when no proxy sat in front of the app, which bypasses IP-based rate
limiting and corrupts logs.

Set it deliberately and exactly:

| Deployment | Setting |
|---|---|
| Direct to the internet, no proxy | leave unset |
| One reverse proxy / load balancer / PaaS router in front | `trustProxy: 1` |
| CDN **and** a load balancer (two hops) | `trustProxy: 2` |
| Proxy on the same host (nginx, local sidecar) | `trustProxy: "loopback"` |
| Known proxy addresses | `trustProxy: ["10.0.0.0/8"]` or a function |

Verify rather than assume: temporarily expose `req.ip` and `req.secure` and send a request through your real stack with a
spoofed `X-Forwarded-For`. The number of hops depends on your infrastructure; this table gives the usual shapes, not
guarantees for a specific provider. Never use `trustProxy: true`: it trusts every hop, including the client's header.

Also needed behind a TLS-terminating proxy if you use `cookie.secure: true`; otherwise Express believes the connection is
plain HTTP and the cookie is never sent.

## Request sanitization

Opt-in: `createApp({ sanitize: true })` or `createSanitizeRequest(options)` on specific routes.

**What it does:** removes keys that start with `$` (MongoDB-style operators such as `$ne`, `$gt`, `$where`) and
`__proto__` from `req.body` and `req.query`, at any depth. With `removeDotted: true` it also removes keys containing `.`.
It assigns a sanitized *copy* (so it works on Express 5, where `req.query` is read-only) and never logs key names or values;
`onSanitize` receives key names only.

**What it does not do:** it does not protect against SQL injection, XSS, command injection, SSRF, path traversal, or mass
assignment, and it cannot know your data model. Validate every input with a schema ([`validate()`](./14-api-reference.md#validate)
or your own), use parameterised queries, and never build query objects from raw request data.

**Why opt-in:** it changes valid input. A JSON field named `"file.txt"` or `"$price"` is legitimate in many applications.
`params` are not sanitized because route params are resolved per route, after application-level middleware has run.

## Request parsing

JSON and URL-encoded bodies default to `100kb` (`bodyLimit`). Too-large bodies answer `413 Payload Too Large` with the same
JSON error as every other failure. Malformed JSON answers `400`. Multipart uploads have their own limits
([File uploads](./09-file-uploads.md)). Remember that your reverse proxy should enforce an upper bound too
(for example nginx `client_max_body_size`).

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

| Concern | How |
|---|---|
| Cookie expiry | `cookie.maxAge` (ms) or `cookie.expires`. |
| Server-side expiry | Your store's TTL (typically derived from `maxAge`). |
| Absolute session lifetime | Save `createdAt` in the session on login and reject old sessions in your own middleware. `rolling` only extends idle time. |
| **Regeneration** | `loginSession()` always regenerates the session id (prevents fixation). Call `regenerateSession(req)` after any privilege change. |
| **Invalidation** | `logoutSession(req, res)` destroys the server-side session and clears the cookie. "Log out everywhere" needs an index from user to session ids in your store; Extruct cannot do this generically. |
| Secret management | Environment variables or a secrets manager; never in source. Rotate by prepending a new secret to the array. |

## CSRF protection

**When you need it:** whenever the browser attaches credentials automatically, i.e. **cookie or session authentication**.
A malicious site can make the browser send those cookies with a forged request. `SameSite=Lax` (our default) blocks most
cross-site POSTs but is not a complete defence (same-site subdomains, older browsers, `GET` side effects).

**When you do not:** APIs that authenticate only through an `Authorization: Bearer ...` header you set from JavaScript.
Browsers never add that header to a cross-site request on their own.

```ts
import { createApp, loginSession, errorHandler, notFoundHandler } from "extruct";
import { createCsrfProtection } from "extruct/csrf";

const csrf = createCsrfProtection({ secret: process.env.CSRF_SECRET! });   // npm install csrf-csrf

const app = createApp({ trustProxy: 1, session: { secret: process.env.SESSION_SECRET!, store } });
app.get("/csrf-token", csrf.tokenHandler);   // SPA fetches { csrfToken }, sends it back as the X-CSRF-Token header
app.use(csrf.protect);                       // every unsafe method below this line is checked
app.post("/login", async (req, res) => { await loginSession(req, { id: "1" }); res.json({ ok: true }); });
app.use(notFoundHandler);
app.use(errorHandler);
```

How it works: a signed token bound to the **session id** is issued as a cookie and as a value your frontend sends back in
`X-CSRF-Token` (or a `_csrf` form field). A token issued for another session, or before a session regeneration, is invalid,
so **fetch a fresh token after login**. Failures respond `403` with code `CSRF_TOKEN_INVALID`.

Options: `getSessionIdentifier` (default `req.session.id`), `cookieName`, `cookieOptions`, `ignoredMethods`, `getToken`, `skip`,
`skipBearerRequests` (exempt requests that carry a Bearer header; only enable it for routes that do not also accept cookies).
With `saveUninitialized: false`, Extruct marks the session as modified when it issues a token so the session id survives.
Extruct is built on `csrf-csrf` (double-submit cookie, signed, session-bound); `csurf` is deprecated and not used.

## JWT

- `verifyToken`/`jwtAuth` accept **only `HS256`** for string/Buffer secrets unless you pass `verifyOptions.algorithms`.
  Pin algorithms for asymmetric keys too. `alg: none` is never accepted.
- Pass `issuer`, `audience` and `maxAge` in `verifyOptions` when you have them, and always sign with `expiresIn`.
- JWTs cannot be revoked before expiry; keep them short-lived or keep a denylist in your own store.

## Passwords

`hashPassword` uses bcrypt with cost **12** (floor 10, enforced) and **rejects passwords over 72 bytes**, because bcrypt
silently ignores everything past that, which would make different long passwords equal. Existing cost-10 hashes keep
verifying. `localStrategy` compares against a dummy hash for unknown users so response time does not reveal which accounts
exist.

## OAuth and redirects

OAuth strategies enable `state` by default (login-CSRF protection; requires `express-session`). Pass `state: false` only if
you provide your own state handling. `successRedirect`/`failureRedirect` are fixed strings from your configuration.
If you redirect to a user-supplied target (`?returnTo=`), validate it:

```ts
import { getSafeRedirect } from "extruct";
res.redirect(getSafeRedirect(req.query.returnTo, "/dashboard"));   // only same-site relative paths pass
```

Extruct's default `serializeUser` (unchanged from 0.1) stores the **whole user object** in the session. Provide `serializeUser`/`deserializeUser`
that store only an id and load the user per request, so the session holds no stale roles or sensitive fields.

## Error responses and logging

- Stack traces are included only when `isProduction` is explicitly `false`, `NODE_ENV === "development"`, or `exposeStack: true`.
  An unset `NODE_ENV` does **not** expose stacks.
- For non-operational errors the client always gets `"Internal server error"`; the message, details and extra fields are never sent.
- Extruct's own error log line contains method and path but never the query string.
- Limits you must handle: `morgan`'s `combined`/`dev` formats log the full URL **including the query string**, so do not put
  secrets in query strings (or use a custom morgan format). The default unexpected-error log prints the error object; some HTTP
  client errors embed request headers, so supply `onUnexpectedError` to redact if you use such clients.
- Never log request bodies on auth routes.

## Middleware ordering that matters

Rate limiting before parsing; Helmet before everything that can respond; sessions before CSRF and Passport; CSRF after sessions and
before routes; `errorHandler` last. Add your own authentication after `createApp()` and before routes; mount rate limiters that key
on `req.user` after authentication.

Next: [Authentication and authorization](./06-authentication.md).
