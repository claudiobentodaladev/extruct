# 6. Authentication and authorization

Extruct supplies building blocks; you keep control of users and storage.

## Typing your user once

`request.user` has Passport's type, `Express.User`, which is an empty interface designed to be merged. Extruct never declares
it (or `SessionData`), so your declarations cannot conflict with ours:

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

`jwtAuth<TPayload>({ secret })` (no `resolveUser`) sets `request.user` to the verified payload. `jwtAuth` returns an
`AuthMiddleware<TUser>`: a normal `RequestHandler` that also carries `TUser` at the type level. Failures become `401` with codes
`TOKEN_EXPIRED`, `TOKEN_NOT_ACTIVE`, `INVALID_TOKEN`; a missing token is a `401` too. `getToken` lets you read the token from a cookie
or header of your choice.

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

All three accept `{ key }` (default `"user"`) if you store the user under a different session property.
`logoutSession(req, res, { cookieName, cookie })` must be given the same cookie name/attributes as your session cookie to clear it.
`sessionAuth()` trusts what is in the session; if accounts can be disabled or roles change, re-check them in your own middleware.

## Authorization

`authorize({ roles: [...] })` reads `user.role`/`user.roles`; `getRoles` adapts any user shape; `check(user, request)` (sync or async)
is the fully custom path and takes precedence. Missing user: `401`. Not allowed: `403`.

## Passwords

```ts
const hash = await hashPassword(plain);          // bcrypt cost 12; throws RangeError for cost < 10 and a 422 AppError over 72 bytes
const ok = await verifyPassword(plain, hash);
```

## Passport

Local and OAuth2 helpers (`localStrategy`, `localLoginHandler`, `oauth2Strategy`, `googleOAuthStrategy`, `githubOAuthStrategy`,
`mountOAuthRoutes`, `configurePassport`) behave as in 0.1, with the secure changes listed in the
[security guide](./05-security.md#oauth-and-redirects) (OAuth `state`, dummy-hash timing). Full signatures are in the
[API reference](./13-api-reference.md#passport).

Next: [Error handling](./07-error-handling.md).
