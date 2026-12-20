# 7. CSRF protection

Cross-Site Request Forgery tricks a logged-in user's browser into sending a request your server will trust, because the
browser attaches the user's cookies automatically. Extruct's optional `extruct/csrf` entry point adds token-based protection on
top of [`csrf-csrf`](https://github.com/Psifi-Solutions/csrf-csrf): a **signed, session-bound, double-submit-cookie** scheme.

```bash
npm install csrf-csrf          # optional peer dependency
```

## Do you need it?

| Your API authenticates with... | CSRF protection |
|---|---|
| **Session cookies** or any auth cookie | **Yes.** The browser sends the cookie on forged requests. |
| `Authorization: Bearer ...` set by your JavaScript | No. Browsers never add that header to a cross-site request on their own. |
| Both, on the same routes | Yes, and do **not** enable `skipBearerRequests` for those routes. |
| Server-side rendered forms with sessions | Yes (use the hidden `_csrf` field). |

`SameSite=Lax` cookies (the default for Extruct sessions) block most cross-site POSTs but are not a complete defence
(same-site subdomains, older browsers, `GET` requests with side effects). Treat CSRF tokens as the real control.

## Setup

CSRF protection needs **cookies** (`cookieParser`) and a **session** (to bind the token to). Mount it after both and before your
routes.

```ts
import { createApp, loginSession, errorHandler, notFoundHandler } from "extruct";
import { createCsrfProtection } from "extruct/csrf";

const csrf = createCsrfProtection({ secret: process.env.CSRF_SECRET! });   // 32+ random characters

const app = createApp({
  trustProxy: 1,
  cookieParser: {},                                                         // REQUIRED by csrf-csrf
  session: { secret: process.env.SESSION_SECRET!, store: sessionStore },
});

app.get("/csrf-token", csrf.tokenHandler);   // SPA fetches { csrfToken }, sends it back as the X-CSRF-Token header
app.use(csrf.protect);                       // every unsafe method below this line is checked

app.post("/login", async (req, res) => {
  const user = await verifyCredentials(req.body);
  await loginSession(req, { id: user.id });
  res.json({ ok: true });
});

app.use(notFoundHandler);
app.use(errorHandler);
```

> **`cookieParser: {}` is mandatory.** Without it `csrf-csrf` cannot read its cookie and the first request fails with a `500`
> (`TypeError: Cannot read properties of undefined (reading 'extruct.csrf')`). If you see that error, enable `cookieParser`.

## How it works

1. The client asks for a token (`GET /csrf-token`). `tokenHandler` generates a token bound to the **session id**, sets a signed
   CSRF cookie (`extruct.csrf`, or `__Host-extruct.csrf` in production), and answers `{ "csrfToken": "..." }` with
   `Cache-Control: no-store`.
2. For every unsafe request the client sends the token back, in the `X-CSRF-Token` header (or a `_csrf` form field).
3. `protect` verifies that the submitted token matches the cookie, that its signature is valid, and that it belongs to the
   current session. Otherwise it answers `403` with code `CSRF_TOKEN_INVALID`.

An attacker's page can make the browser send the cookie, but cannot read your token (same-origin policy) and therefore cannot
add the matching header.

Verified flow (supertest agent):

| Step | Result |
|---|---|
| `GET /csrf-token` | `200 { csrfToken }`, sets `extruct.csrf` and the session cookie |
| `POST /act` without a token | `403 {"success":false,"message":"Invalid or missing CSRF token"}` |
| `POST /act` with `X-CSRF-Token` | `200` |
| `POST /login` (calls `loginSession`, which regenerates the session id) | `200` |
| `POST /act` with the **old** token | `403` (the token was bound to the previous session id) |
| `GET /csrf-token` again, then `POST /act` | `200` |
| `POST /act` as a form with `_csrf` field | `200` |

**Fetch a fresh token after login and logout**, and any time you call `regenerateSession()`.

## Sending the token

### Single-page applications

```ts
let csrfToken: string | undefined;

async function api(path: string, init: RequestInit = {}) {
  if (!csrfToken) {
    csrfToken = (await (await fetch("/csrf-token", { credentials: "include" })).json()).csrfToken;
  }
  const response = await fetch(path, {
    ...init,
    credentials: "include",                                   // send cookies
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken!, ...init.headers },
  });
  if (response.status === 403) csrfToken = undefined;         // refetch next time (for example after login)
  return response;
}
```

For a different origin, your [CORS](./06-security.md#cors) configuration must allow credentials and the `X-CSRF-Token` header
(the `cors` package reflects requested headers unless you set `allowedHeaders`).

### Server-rendered forms

```ts
app.get("/settings", (req, res) => {
  res.send(`<form method="post" action="/settings">
    <input type="hidden" name="_csrf" value="${csrf.generateToken(req, res)}">
    ...
  </form>`);
});
```

The default `getToken` reads the `X-CSRF-Token` header first, then `body._csrf` (so the URL-encoded body parser must run first, which
`createApp()` guarantees).

## Options

```ts
createCsrfProtection({
  secret,                       // required
  getSessionIdentifier,         // default: req.session.id
  cookieName,                   // default: "__Host-extruct.csrf" in production, "extruct.csrf" otherwise
  cookieOptions,                // default: { httpOnly: true, sameSite: "lax", secure: isProduction, path: "/" }
  ignoredMethods,               // default: ["GET", "HEAD", "OPTIONS"]
  getToken,                     // default: X-CSRF-Token header, then body._csrf
  skip,                         // (req) => boolean
  skipBearerRequests,           // default: false
  isProduction,                 // default: NODE_ENV === "production"
});
```

| Option | Details |
|---|---|
| `secret` | HMAC secret: a string, an array of strings (first signs, all verify), or `(req?) => string \| string[]`. Load from the environment; use 32+ random characters. |
| `getSessionIdentifier` | Binds the token to something that identifies the user/session. Default requires `express-session` and throws a clear error if it is missing. |
| `cookieName` / `cookieOptions` | The `__Host-` prefix requires `Secure`, `Path=/` and no `Domain`: it needs HTTPS, which is why development uses the plain name. |
| `ignoredMethods` | Methods that are never checked. Keep `GET`/`HEAD`/`OPTIONS` safe: never perform side effects on them. |
| `getToken` | Where to read the submitted token, for example a custom header. |
| `skip` | Exempt specific requests, for example webhooks authenticated by a signature. |
| `skipBearerRequests` | Skip requests carrying `Authorization: Bearer <token>`. Safe because a cross-site attacker cannot set that header without passing your CORS preflight. Enable it only for routes that do **not** also accept cookie authentication. |

### The returned object

| Member | Purpose |
|---|---|
| `protect` | Middleware. `403 CSRF_TOKEN_INVALID` (a `ForbiddenError`) through your error handler when the token is invalid or missing. |
| `tokenHandler` | `GET` handler responding `{ csrfToken }` with `Cache-Control: no-store`. |
| `generateToken(req, res)` | Issues a token and sets the cookie. Use it for server-rendered pages. |
| `validateRequest(req)` | Validates without responding, for custom flows. |

### Session persistence detail

With `saveUninitialized: false`, an untouched session is never persisted and would receive a new id on the next request, which
would invalidate the token. `generateToken` therefore marks the session as modified (`__extructCsrf`) so the id survives. You do
not need to do anything, but do not strip unknown keys from the session object.

## Without `express-session`

If you authenticate with a cookie that is not an `express-session` session (for example a signed cookie holding a user id), supply
`getSessionIdentifier` so tokens are still bound to the user:

```ts
const csrf = createCsrfProtection({
  secret: process.env.CSRF_SECRET!,
  getSessionIdentifier: (req) => {
    const id = (req as { cookies?: Record<string, string> }).cookies?.auth_session;
    if (!id) throw new Error("No auth cookie");
    return id;
  },
});
```

Use an identifier that changes on login and logout, so tokens do not survive an authentication change.

## Webhooks and machine clients

```ts
const csrf = createCsrfProtection({
  secret: process.env.CSRF_SECRET!,
  skip: (req) => req.path.startsWith("/webhooks/"),       // these verify a provider signature instead
});
```

Mount routes that use token authentication either outside the protected section or behind `skipBearerRequests: true`.

## Secrets and rotation

Pass an array to rotate without invalidating live tokens: `secret: [newSecret, oldSecret]`. Tokens are signed with the first
and accepted if any matches. Remove the old secret after the longest token lifetime has passed.

## Testing CSRF

```ts
const agent = request.agent(app);                                   // keeps cookies
const { body } = await agent.get("/csrf-token");
await agent.post("/act").set("X-CSRF-Token", body.csrfToken).expect(200);
await agent.post("/act").expect(403);
```

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `500` with `Cannot read properties of undefined (reading 'extruct.csrf')` | `cookieParser` not mounted | `createApp({ cookieParser: {} })` |
| `500` with `CSRF protection needs express-session mounted before it ...` | No session and no `getSessionIdentifier` | Add `session` or provide `getSessionIdentifier` |
| `403` on the first POST after login | Token was issued for the pre-login session | Fetch a new token after `loginSession` |
| `403` only in production | `__Host-` cookie needs HTTPS and `Secure`; `trustProxy` wrong so Express thinks the connection is HTTP | Fix TLS/`trustProxy` ([Security](./06-security.md#trust-proxy)) |
| `403` from a browser on another origin | Cookie not sent: missing `credentials: "include"` or `SameSite` blocks it | Same-site deployment, or `sameSite: "none"` + `secure: true` in `cookieOptions` |
| Preflight fails | `X-CSRF-Token` header not allowed by CORS | Allow the header (`allowedHeaders`) |

Next: [Authentication and authorization](./08-authentication.md).
