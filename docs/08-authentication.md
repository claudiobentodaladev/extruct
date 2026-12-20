# 8. Authentication and authorization

Extruct supplies building blocks; you keep control of users and storage. Nothing here talks to a database: you look users up,
Extruct hashes, signs, verifies, stores sessions and authorizes.

## Choosing an approach

| | JWT (`jwtAuth`) | Sessions (`sessionAuth`) | Passport (local / OAuth) |
|---|---|---|---|
| State | Stateless token | Server-side session + cookie | Usually sessions, or JWT via `onSuccess` |
| Best for | Mobile apps, service-to-service, SPAs using headers | Browser apps on your own domain | Social login, existing Passport strategies |
| Revocation | Hard (short expiry or denylist) | Easy (destroy the session) | As the chosen mode |
| CSRF needed | No (header-based) | **Yes** ([guide](./07-csrf.md)) | Yes when cookie-based |
| Needs a store | No | Yes in production | Yes when cookie-based |

## Typing your user once

`request.user` has Passport's type, `Express.User`, which is an empty interface designed to be merged. Extruct never declares it
(or `SessionData`), so your declarations cannot conflict with ours:

```ts
// types/app.d.ts
import "express-session";

export interface AppUser { id: string; role: "admin" | "member" }

declare module "express-session" {
  interface SessionData { user?: AppUser }    // used by sessionAuth()/loginSession() with the default key "user"
}
declare global {
  namespace Express { interface User extends AppUser {} }   // request.user becomes AppUser everywhere
}
```

Or skip global merging and type per route: `getUser<AppUser>(req)`, `requireUser<AppUser>(req)`, `isAuthenticated<AppUser>(req)`.

### Accessors

| Function | Returns | When nobody is signed in |
|---|---|---|
| `getUser<T>(req)` | `T \| undefined` | `undefined` |
| `requireUser<T>(req)` | `T` | throws `UnauthorizedError` (`401`) |
| `isAuthenticated<T>(req)` | type guard narrowing to `AuthenticatedRequest<T>` | `false` |

## Passwords

```ts
import { hashPassword, verifyPassword } from "extruct";

const hash = await hashPassword(plain);          // bcrypt, cost 12
const ok = await verifyPassword(plain, hash);    // boolean
await hashPassword(plain, 13);                   // custom cost (10-31)
```

| Rule | Behaviour |
|---|---|
| Default cost | `DEFAULT_SALT_ROUNDS = 12` |
| Cost floor | below 10, not an integer, or above 31 throws `RangeError("saltRounds must be an integer between 10 and 31.")` |
| Length | more than `BCRYPT_MAX_PASSWORD_BYTES = 72` **bytes** (UTF-8) rejects with a `422` `UnprocessableEntityError`, code `PASSWORD_TOO_LONG` |
| Old hashes | Cost-10 hashes verify normally |

bcrypt ignores everything after 72 bytes; rejecting instead of truncating prevents two different long passwords from being equal.
Validate the length first ([Validation](./05-validation.md)) so users get a `400` with a clear message.

Store the hash only, never the password. Compare with `verifyPassword` (constant-time inside bcrypt), and respond identically
whether the account or the password was wrong:

```ts
const user = await users.findByEmail(email);
const ok = user ? await verifyPassword(password, user.passwordHash) : false;
if (!user || !ok) throw new UnauthorizedError("Invalid credentials");
```

(The look-up still returns faster for unknown users here; `localStrategy` below equalises timing for you with a dummy hash.)

## JWT

```ts
import { jwtAuth, authorize, signToken, requireUser } from "extruct";

interface Payload { sub: string; role: "admin" | "member" }
interface User { id: string; isAdmin: boolean }

const auth = jwtAuth({
  secret: process.env.JWT_SECRET!,
  verifyOptions: { algorithms: ["HS256"], issuer: "my-api", audience: "web" },
  // TPayload is inferred from the parameter annotation, TUser from the return type:
  resolveUser: async (payload: Payload): Promise<User> => ({ id: payload.sub, isAdmin: payload.role === "admin" }),
});

app.get("/admin", auth, authorize<User>({ check: (user) => user.isAdmin }), (req, res) => {
  res.json({ user: requireUser<User>(req) });
});
```

### Signing and verifying

```ts
const token = signToken({ sub: user.id, role: user.role }, secret, { expiresIn: "15m", issuer: "my-api", audience: "web" });
const payload = verifyToken<Payload>(token, secret, { issuer: "my-api", audience: "web" });   // throws on failure
```

`signToken` and `verifyToken` are thin wrappers over `jsonwebtoken` (native `SignOptions` / `VerifyOptions`).
`DEFAULT_JWT_ALGORITHMS` is `["HS256"]`: for string/Buffer secrets `verifyToken` accepts only those unless
`options.algorithms` is given. For asymmetric keys, always pin:

```ts
const auth = jwtAuth({
  secret: publicKeyPem,                                      // verify with the public key
  verifyOptions: { algorithms: ["RS256"], issuer: "https://auth.example.com", audience: "my-api" },
});
const token = signToken(payload, privateKeyPem, { algorithm: "RS256", expiresIn: "10m" });
```

### `jwtAuth` behaviour

| Aspect | Behaviour |
|---|---|
| Token source | `Authorization: Bearer <token>` (scheme is case-insensitive). Override with `getToken(req)`. |
| No token | `401`, message `Missing authentication token`, code `UNAUTHORIZED` |
| Bad signature/format | `401`, `Invalid authentication token`, code `INVALID_TOKEN` |
| Expired | `401`, `Session expired, please sign in again`, code `TOKEN_EXPIRED` |
| `nbf` in the future | `401`, `Token is not active yet`, code `TOKEN_NOT_ACTIVE` |
| `alg: none` | rejected as `INVALID_TOKEN` (verified) |
| Success | `request.user` = `resolveUser(payload, req)` result, or the payload itself when there is no `resolveUser` |
| Errors in `resolveUser` | Forwarded to the error handler (throw a `ForbiddenError` for disabled accounts) |

`jwtAuth` returns an `AuthMiddleware<TUser>`: a normal `RequestHandler` that also carries `TUser` at the type level.

Verified payload shape from a signed token: `{"sub":"1","role":"member","iat":...,"exp":...}`.

### Reading the token from a cookie or another header

```ts
jwtAuth({
  secret,
  getToken: (req) => req.cookies?.access_token ?? req.get("x-api-token") ?? undefined,
});
```

If the token lives in a cookie, the request is cookie-authenticated, so **enable [CSRF protection](./07-csrf.md)**.

### Re-checking the user on every request

A JWT is trusted until it expires. If accounts can be disabled or roles change, load the current user:

```ts
jwtAuth({
  secret,
  resolveUser: async (payload: { sub: string }) => {
    const user = await users.findById(payload.sub);
    if (!user || user.disabled) throw new UnauthorizedError("Account unavailable");
    return user;
  },
});
```

## Sessions

```ts
import { loginSession, logoutSession, sessionAuth } from "extruct";

app.post("/login", async (req, res) => {
  const user = await verifyCredentials(req.body);           // yours
  await loginSession(req, { id: user.id, role: user.role }); // regenerates the id, stores the user, saves
  res.json({ ok: true });
});
app.get("/me", sessionAuth<AppUser>(), (req, res) => res.json(req.user));
app.post("/logout", async (req, res) => { await logoutSession(req, res); res.json({ ok: true }); });
```

| Function | Behaviour |
|---|---|
| `loginSession(req, user, { key? })` | Regenerates the session id (prevents fixation; existing session data is discarded), stores `user` under `key` (default `"user"`), saves. Throws if `express-session` is not mounted. |
| `regenerateSession(req)` | Issues a new session id. Call after any privilege change. |
| `logoutSession(req, res?, { cookieName?, cookie? })` | Destroys the server-side session and, when `res` is given, clears the cookie (`connect.sid` by default). Pass the same cookie name/attributes as your session cookie. |
| `sessionAuth({ key? })` | Requires a user in the session and exposes it as `request.user`; otherwise `401` ("You must be signed in to access this resource"). |

Verified: before login `GET /me` is `401`; after `loginSession` it returns the stored user; after `logoutSession` it is `401` again
and the response clears the cookie.

`sessionAuth()` trusts what is in the session; if accounts can be disabled or roles change, re-check them in your own middleware.
Sessions need a production store ([Security](./06-security.md#cookies-and-sessions)) and CSRF protection ([guide](./07-csrf.md)).

## Authorization

`authorize` runs after an authentication middleware that populates `request.user`.

```ts
authorize({ roles: ["admin"] })                                       // user.role or user.roles contains "admin"
authorize<User>({ roles: ["admin"], getRoles: (u) => u.permissions }) // adapt any user shape
authorize<User>({ check: (user, req) => user.id === req.params.id })  // fully custom, sync or async
```

| Option | Details |
|---|---|
| `roles` | User needs **at least one** of these. |
| `getRoles(user)` | Extracts roles. Default reads `user.role` and `user.roles`. |
| `check(user, req)` | Custom decision; takes precedence over `roles`. May be async. |
| *(no options)* | Only requires that a user exists. |

No user gives `401`; a user who is not allowed gives `403` (`FORBIDDEN`, "You do not have permission to perform this action").
Verified: a `member` calling an `admin` route gets `403`; an `admin` gets `200`.

### Ownership checks belong close to the data

```ts
router.delete("/posts/:id", auth, async (req, res) => {
  const post = await posts.find(req.params.id);
  if (!post) throw new NotFoundError("Post not found");
  if (post.authorId !== requireUser<AppUser>(req).id) throw new ForbiddenError();
  await posts.remove(post.id);
  res.status(204).end();
});
```

Use `authorize({ check })` when the decision only needs the user and the request; load the resource in the handler when you need it
anyway.

## Passport

Passport helpers cover local (email + password) and OAuth2 logins. They keep failures flowing through the normal JSON error
pipeline instead of Passport's bare-text `401`.

### Wiring

Pass the strategies to `createApp`; Extruct mounts `passport.initialize()` and `passport.session()` after the session:

```ts
const app = createApp({
  session: { secret: process.env.SESSION_SECRET!, store: sessionStore },
  passport: {
    strategies: [localStrategy({ /* ... */ })],
    serializeUser: (user, done) => done(null, (user as AppUser).id),                         // store only the id
    deserializeUser: (id, done) => users.findPublicById(id as string).then((u) => done(null, u ?? false), done),
  },
});
```

Or call `configurePassport(app, options)` yourself. Options: `strategies`, `serializeUser`, `deserializeUser`, `session`
(`false` skips `passport.session()` for stateless setups). The default `serializeUser` stores the **whole user object** in the session,
so provide id-based (de)serialization in real applications. The `passport` singleton and the `Strategy` type are re-exported.

### Local strategy

```ts
import { localStrategy, localLoginHandler } from "extruct";

const strategy = localStrategy({
  usernameField: "email",                              // default "email"
  passwordField: "password",                           // default "password"
  findUser: (email) => db.users.findByEmail(email),     // TRecord | null | undefined
  getPasswordHash: (record) => record.passwordHash,
  toPublicUser: (record) => ({ id: record.id, email: record.email, role: record.role }),   // REQUIRED
});

app.post("/login", localLoginHandler());
```

- `toPublicUser` is **required**: it separates your internal record (with the hash) from what becomes `request.user` and is sent back.
- For unknown users a dummy bcrypt hash (default cost) is compared, so response time does not reveal which accounts exist.
- Failure answers `401` `{"success":false,"message":"Invalid credentials"}`, identical for wrong password and unknown user (verified).
- `localLoginHandler()` establishes the session and answers `sendSuccess(res, { message: "Logged in", data: user })`.
  Verified: `{"success":true,"message":"Logged in","data":{"id":"1","email":"a@b.co","role":"admin"}}`, and a follow-up request with the
  cookie is authenticated.
- Missing credentials in the body are reported by Passport's message (still a `401`).

JWT instead of a session:

```ts
app.post("/token", localLoginHandler({
  establishSession: false,                              // nothing touches the session
  onSuccess: (user, _req, res) =>
    sendSuccess(res, { message: "Logged in", data: { token: signToken({ sub: (user as AppUser).id }, secret, { expiresIn: "15m" }) } }),
}));
```

Verified: no `Set-Cookie` is sent in this mode.

### OAuth2: Google, GitHub, any provider

```ts
import { googleOAuthStrategy, githubOAuthStrategy, oauth2Strategy, mountOAuthRoutes } from "extruct";

const google = googleOAuthStrategy({
  clientID: process.env.GOOGLE_CLIENT_ID!,
  clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
  callbackURL: "https://api.example.com/auth/google/callback",
  scope: ["profile", "email"],
  handleUser: async (_accessToken, _refreshToken, profile) => users.upsertFromGoogle(profile),   // returns your user
});

const github = githubOAuthStrategy({ clientID, clientSecret, callbackURL, scope: ["user:email"], handleUser });

const custom = oauth2Strategy("acme", {
  clientID, clientSecret, callbackURL,
  authorizationURL: "https://idp.example.com/oauth/authorize",
  tokenURL: "https://idp.example.com/oauth/token",
  handleUser: async (accessToken, _refresh, profile) => users.upsertFromAcme(accessToken, profile),
});
```

- `handleUser(accessToken, refreshToken, profile)` returns your user object, which becomes `request.user`. Return only fields that
  are safe to expose.
- `state` defaults to **`true`** (login-CSRF protection, requires `express-session`). Pass `state: false` only with your own handling.
- `oauth2Strategy(name, options)` registers under `name`; that name is the `provider` you give to `mountOAuthRoutes`.
- Registered strategy names: `"google"`, `"github"` (the pre-configured wrappers), or the `name` you pass to `oauth2Strategy`.

Routes:

```ts
const router = createRouter();
mountOAuthRoutes(router, { provider: "google", scope: ["profile", "email"], successRedirect: "/dashboard", failureRedirect: "/login?error=1" });
app.use("/auth", router);
// GET /auth/google            -> redirects to the provider
// GET /auth/google/callback   -> handles the callback, then redirects or responds
```

| `OAuthRouteOptions` | Meaning |
|---|---|
| `provider` | Strategy name |
| `scope` | Scopes requested on the first route |
| `successRedirect` / `failureRedirect` | Fixed strings from your configuration |
| `session` | Default `true`; `false` for stateless |
| `onSuccess(req, res)` | Full control, for example issue a JWT |

Without `onSuccess` or `successRedirect`, the callback responds `sendSuccess(res, { message: "Authenticated", data: request.user })`.
Behaviour against live Google/GitHub endpoints is not exercised by the automated tests.

For redirects to a user-supplied target, always go through `getSafeRedirect` ([Security](./06-security.md#oauth-and-redirects)).

## Putting it together

A browser app with local login, sessions, CSRF and roles:

```ts
const csrf = createCsrfProtection({ secret: process.env.CSRF_SECRET! });
const app = createApp({
  trustProxy: 1, cookieParser: {}, session: { secret: process.env.SESSION_SECRET!, store },
  passport: { strategies: [localStrategy({ /* ... */ })], serializeUser, deserializeUser },
});
app.get("/csrf-token", csrf.tokenHandler);
app.use(csrf.protect);
app.post("/login", createRateLimiterPreset("login"), localLoginHandler());
app.get("/admin", sessionAuth<AppUser>(), authorize<AppUser>({ roles: ["admin"] }), adminHandler);
```

More complete versions are in [Recipes](./17-recipes.md).

Next: [Error handling](./09-error-handling.md).
