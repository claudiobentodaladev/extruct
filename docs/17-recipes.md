# 17. Recipes

End-to-end patterns that combine several parts of Extruct. `db`, `users`, `sessionStore`, `sharedStore` and similar names stand for
your own code and infrastructure.

- [JWT API with access and refresh tokens](#jwt-api-with-access-and-refresh-tokens)
- [Single-page app with session cookies and CSRF](#single-page-app-with-session-cookies-and-csrf)
- [Role-based access control](#role-based-access-control)
- [Google OAuth login with sessions](#google-oauth-login-with-sessions)
- [Avatar upload with validation and cleanup](#avatar-upload-with-validation-and-cleanup)
- [Public API with API keys and per-key limits](#public-api-with-api-keys-and-per-key-limits)
- [Mapping database errors to HTTP errors](#mapping-database-errors-to-http-errors)
- [Per-tenant CORS](#per-tenant-cors)
- [Problem Details API](#problem-details-api)
- [Pagination and filtering endpoint](#pagination-and-filtering-endpoint)

## JWT API with access and refresh tokens

Short-lived access tokens (JWT, stateless) plus a refresh token stored server-side so it can be revoked.

```ts
import { createHash, randomBytes } from "node:crypto";
import {
  UnauthorizedError, body, createApp, createRateLimiterPreset, createRouter, errorHandler, jwtAuth,
  matchedData, notFoundHandler, sendSuccess, signToken, validate, verifyPassword,
} from "extruct";

const accessSecret = process.env.JWT_SECRET!;
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

async function issueTokens(user: { id: string; role: string }) {
  const accessToken = signToken({ sub: user.id, role: user.role }, accessSecret, { expiresIn: "10m", issuer: "my-api", audience: "web" });
  const refreshToken = randomBytes(48).toString("base64url");
  await db.refreshTokens.insert({ hash: sha256(refreshToken), userId: user.id, expiresAt: Date.now() + 30 * 24 * 3600 * 1000 });
  return { accessToken, refreshToken };                      // store only the hash server-side
}

const auth = createRouter();

auth.post("/login", createRateLimiterPreset("login"),
  ...validate(body("email").isEmail().normalizeEmail(), body("password").isString().bail().isLength({ min: 1, max: 72 })),
  async (req, res) => {
    const { email, password } = matchedData<{ email: string; password: string }>(req);
    const user = await db.users.findByEmail(email);
    if (!user || !(await verifyPassword(password, user.passwordHash))) throw new UnauthorizedError("Invalid credentials");
    sendSuccess(res, { message: "Logged in", data: await issueTokens(user) });
  });

auth.post("/refresh", createRateLimiterPreset("auth"), ...validate(body("refreshToken").isString().notEmpty()), async (req, res) => {
  const { refreshToken } = matchedData<{ refreshToken: string }>(req);
  const record = await db.refreshTokens.take(sha256(refreshToken));          // delete-and-return: each token works once (rotation)
  if (!record || record.expiresAt < Date.now()) throw new UnauthorizedError("Invalid refresh token", { code: "INVALID_REFRESH_TOKEN" });
  const user = await db.users.findById(record.userId);
  if (!user) throw new UnauthorizedError("Invalid refresh token", { code: "INVALID_REFRESH_TOKEN" });
  sendSuccess(res, { message: "Refreshed", data: await issueTokens(user) });
});

const api = createRouter();
api.use(jwtAuth({ secret: accessSecret, verifyOptions: { algorithms: ["HS256"], issuer: "my-api", audience: "web" } }));
api.get("/me", (req, res) => sendSuccess(res, { message: "Current user", data: req.user }));

const app = createApp({ trustProxy: 1, requestId: true });
app.use("/auth", auth);
app.use("/api", api);
app.use(notFoundHandler);
app.use(errorHandler);
```

Notes: rotate refresh tokens on every use and revoke the whole family if a used token appears again; the client should treat a
`TOKEN_EXPIRED` code (enable `includeCode`) as the cue to call `/auth/refresh`. Never store refresh tokens in `localStorage`
if you can avoid it; an `httpOnly` cookie (with CSRF protection for the refresh route) is safer.

## Single-page app with session cookies and CSRF

```ts
import {
  UnauthorizedError, body, createApp, createRateLimiterPreset, createRouter, errorHandler, loginSession,
  logoutSession, notFoundHandler, sessionAuth, validate, verifyPassword,
} from "extruct";
import { createCsrfProtection } from "extruct/csrf";

interface AppUser { id: string; role: "admin" | "member" }

const csrf = createCsrfProtection({ secret: process.env.CSRF_SECRET! });

const app = createApp({
  trustProxy: 1,
  requestId: true,
  cookieParser: {},                                           // required by CSRF
  cors: { origin: ["https://app.example.com"], credentials: true },
  session: { secret: [process.env.SESSION_SECRET!], store: sessionStore, rolling: true },
});

app.get("/csrf-token", csrf.tokenHandler);                    // SPA: fetch once, again after login/logout
app.use(csrf.protect);                                        // all unsafe methods below are checked

app.post("/login", createRateLimiterPreset("login"),
  ...validate(body("email").isEmail(), body("password").isString().notEmpty()),
  async (req, res) => {
    const user = await db.users.findByEmail(req.body.email);
    if (!user || !(await verifyPassword(req.body.password, user.passwordHash))) throw new UnauthorizedError("Invalid credentials");
    await loginSession(req, { id: user.id, role: user.role } satisfies AppUser);
    res.json({ ok: true });                                   // client must now refetch /csrf-token
  });

app.get("/me", sessionAuth<AppUser>(), (req, res) => res.json(req.user));
app.post("/logout", sessionAuth<AppUser>(), async (req, res) => { await logoutSession(req, res); res.json({ ok: true }); });

app.use(notFoundHandler);
app.use(errorHandler);
```

Client sequence: `GET /csrf-token` &rarr; `POST /login` with the token header &rarr; `GET /csrf-token` again &rarr; every later unsafe request
carries the new token. See [CSRF](./07-csrf.md#sending-the-token) for the fetch wrapper.

## Role-based access control

```ts
import { authorize, jwtAuth, requireUser, ForbiddenError, NotFoundError, createRouter } from "extruct";

interface User { id: string; roles: string[] }

const auth = jwtAuth({ secret, resolveUser: async (p: { sub: string }): Promise<User> => db.users.loadForAuth(p.sub) });
const router = createRouter();
router.use(auth);

router.get("/reports", authorize<User>({ roles: ["admin", "analyst"], getRoles: (u) => u.roles }), listReports);
router.delete("/users/:id", authorize<User>({ roles: ["admin"], getRoles: (u) => u.roles }), deleteUser);

// Ownership OR role
router.put("/posts/:id", async (req, res) => {
  const me = requireUser<User>(req);
  const post = await db.posts.find(req.params.id);
  if (!post) throw new NotFoundError("Post not found");
  if (post.authorId !== me.id && !me.roles.includes("editor")) throw new ForbiddenError();
  res.json(await db.posts.update(post.id, req.body));
});

// Custom async check
router.get("/projects/:id", authorize<User>({ check: (user, req) => db.projects.isMember(req.params.id, user.id) }), getProject);
```

Return `404` instead of `403` for resources the user must not know exist.

## Google OAuth login with sessions

```ts
import { createApp, createRouter, errorHandler, googleOAuthStrategy, mountOAuthRoutes, notFoundHandler, sessionAuth } from "extruct";

const app = createApp({
  trustProxy: 1,
  session: { secret: process.env.SESSION_SECRET!, store: sessionStore },     // OAuth state needs a session
  passport: {
    strategies: [
      googleOAuthStrategy({
        clientID: process.env.GOOGLE_CLIENT_ID!,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
        callbackURL: "https://api.example.com/auth/google/callback",
        scope: ["profile", "email"],
        handleUser: async (_access, _refresh, profile) => {
          const user = await db.users.upsertByGoogleId(profile.id, { name: profile.displayName, email: profile.emails?.[0]?.value });
          return { id: user.id, role: user.role };                                // only safe fields
        },
      }),
    ],
    serializeUser: (user, done) => done(null, (user as { id: string }).id),
    deserializeUser: (id, done) => db.users.findPublic(id as string).then((u: unknown) => done(null, u ?? false), done),
  },
});

const auth = createRouter();
mountOAuthRoutes(auth, { provider: "google", scope: ["profile", "email"], successRedirect: "/dashboard", failureRedirect: "/login?error=oauth" });
app.use("/auth", auth);

app.get("/api/me", sessionAuth(), (req, res) => res.json(req.user));
app.use(notFoundHandler);
app.use(errorHandler);
```

Register `https://api.example.com/auth/google/callback` with the provider. For a cross-origin SPA, finish with
`onSuccess: (req, res) => res.redirect(getSafeRedirect(req.session.returnTo, "/"))` rather than a fixed path.

## Avatar upload with validation and cleanup

```ts
import { createRouter, createRateLimiterPreset, matchedData, sendSuccess, body, validate, requireUser, NotFoundError } from "extruct";
import { createDiskStorage, createUpload, sanitizeFilename } from "extruct/upload";
import { unlink } from "node:fs/promises";

const avatars = createUpload({
  storage: createDiskStorage({ destination: "/var/app/uploads/avatars" }),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  allowedMimeTypes: ["image/png", "image/jpeg", "image/webp"],
  allowedExtensions: [".png", ".jpg", ".jpeg", ".webp"],
  verifySignature: true,
});

const router = createRouter();
router.post(
  "/profile/avatar",
  sessionAuth<AppUser>(),
  createRateLimiterPreset("sensitive"),
  avatars.single("avatar", { required: true }),
  ...validate(body("alt").optional().trim().isLength({ max: 120 })),
  async (req, res) => {
    const file = req.file!;
    try {
      await db.profiles.update(requireUser<AppUser>(req).id, {
        avatarFile: file.filename,                                   // generated name
        avatarOriginalName: sanitizeFilename(file.originalname),     // metadata only
        alt: matchedData(req).alt,
      });
    } catch (error) {
      await unlink(file.path).catch(() => undefined);                // Extruct only cleans its own validation failures
      throw error;
    }
    sendSuccess(res, { status: 201, message: "Avatar updated" });
  },
);
```

## Public API with API keys and per-key limits

```ts
import { UnauthorizedError, createApp, createRateLimiter, ipBasedKey, createRouter, errorHandler, notFoundHandler } from "extruct";

const app = createApp({ cors: { origin: "*" }, rateLimit: { limit: 60, windowMs: 60_000, store: sharedStore } });   // anonymous floor

const api = createRouter();
api.use(async (req, _res, next) => {
  const key = req.get("x-api-key");
  if (!key) throw new UnauthorizedError("API key required");
  const client = await db.apiKeys.lookup(key);                       // compare hashes in real code
  if (!client) throw new UnauthorizedError("Invalid API key");
  (req as { client?: unknown }).client = client;
  next();
});
api.use(createRateLimiter({
  windowMs: 60_000,
  limit: async (req) => ((req as { client?: { plan: string } }).client?.plan === "pro" ? 1000 : 100),
  keyGenerator: (req) => req.get("x-api-key") ?? ipBasedKey(req),
  store: sharedStore,
}));
api.get("/items", listItems);

app.use("/v1", api);
app.use(notFoundHandler);
app.use(errorHandler);
```

## Mapping database errors to HTTP errors

```ts
import { ConflictError, NotFoundError, defineErrorConverter, registerErrorConverter } from "extruct";

class UniqueConstraintError extends Error { constructor(readonly field: string) { super("unique constraint"); } }   // from your data layer
class RecordNotFoundError extends Error {}

registerErrorConverter(defineErrorConverter({
  name: "unique-constraint",
  test: (e): e is UniqueConstraintError => e instanceof UniqueConstraintError,
  convert: (e) => new ConflictError(`${e.field} is already in use`, { code: "DUPLICATE_VALUE", cause: e }),
}));

registerErrorConverter(defineErrorConverter({
  name: "record-not-found",
  test: (e): e is RecordNotFoundError => e instanceof RecordNotFoundError,
  convert: (e) => new NotFoundError("Resource not found", { cause: e }),
}));
```

Now `await db.users.create(...)` can throw the driver-level errors anywhere in your handlers and clients still receive stable `409` /
`404` bodies. Register converters once at startup, before `app.listen`.

## Per-tenant CORS

```ts
import { createApp } from "extruct";

const app = createApp({
  cors: {
    credentials: true,
    origin: (origin, callback) => {
      if (!origin) return callback(null, false);                    // non-browser clients: no CORS headers
      tenantStore.isAllowedOrigin(origin).then((ok) => callback(null, ok), callback);
    },
  },
});
```

Cache `isAllowedOrigin` (CORS runs on every request, and preflights double it). Never return `true` for unknown origins.

## Problem Details API

```ts
import { createApp, createErrorHandler, createNotFoundHandler, notFoundHandler } from "extruct";

const app = createApp({ requestId: true });
// routes...
app.use(notFoundHandler);
app.use(createErrorHandler({ problemDetails: { typeBaseUri: "https://api.example.com/problems/" } }));
// 404 -> { "type": "https://api.example.com/problems/route_not_found", "title": "Not Found", "status": 404,
//          "detail": "Route GET /x does not exist", "code": "ROUTE_NOT_FOUND", "requestId": "..." }
```

Serve documentation for each `code` at `https://api.example.com/problems/<code-lowercase>` so the `type` URI resolves.

## Pagination and filtering endpoint

```ts
import { createRouter, matchedData, param, query, validate, sendSuccess } from "extruct";

const router = createRouter();

router.get("/orders",
  ...validate(
    query("page").default("1").isInt({ min: 1 }).toInt(),
    query("pageSize").default("20").isInt({ min: 1, max: 100 }).toInt(),
    query("status").optional().isIn(["open", "paid", "cancelled"]),
    query("from").optional().isISO8601().toDate(),
    query("sort").default("-createdAt").isIn(["createdAt", "-createdAt", "total", "-total"]),
  ),
  async (req, res) => {
    const { page, pageSize, status, from, sort } = matchedData(req, { locations: ["query"] });   // same on Express 4 and 5
    const result = await db.orders.list({ page, pageSize, status, from, sort });
    sendSuccess(res, { message: "Orders", data: { items: result.items, page, pageSize, total: result.total } });
  });
```

Next: [Troubleshooting and FAQ](./18-troubleshooting.md).
