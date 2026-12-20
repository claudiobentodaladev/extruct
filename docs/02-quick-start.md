# 2. Quick start

In this guide you build a small but production-shaped API: validated login, JWT-protected routes, per-endpoint rate limiting,
health checks, request IDs, safe errors and graceful shutdown. Everything in it is real, runnable code; the test-covered
version of a similar app lives in [`examples/quickstart.ts`](../examples/quickstart.ts).

## 1. Install

```bash
mkdir my-api && cd my-api
npm init -y
npm install extruct express
npm install -D typescript tsx @types/node @types/express
```

## 2. Configure the environment

Create a `.env` file (never commit it):

```bash
PORT=3000
# 32+ random characters. Generate one with:  node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
JWT_SECRET=replace-me-with-a-long-random-string
```

## 3. Write the server

`server.ts`:

```ts
import {
  UnauthorizedError,
  bootstrap,
  body,
  createApp,
  createHealthRouter,
  createRateLimiterPreset,
  createRouter,
  errorHandler,
  hashPassword,
  jwtAuth,
  loadEnv,
  notFoundHandler,
  sendSuccess,
  signToken,
  validate,
  verifyPassword,
} from "extruct";

loadEnv({ required: ["PORT", "JWT_SECRET"] });       // fail fast, naming every missing variable
const jwtSecret = process.env.JWT_SECRET!;

interface UserRecord { id: string; email: string; passwordHash: string }

async function main() {
  // Stand-in for your data layer. Extruct has no database opinion.
  const users = new Map<string, UserRecord>();
  users.set("demo@example.com", {
    id: "1",
    email: "demo@example.com",
    passwordHash: await hashPassword("correct-horse-battery"),   // bcrypt, cost 12
  });

  const app = createApp({
    requestId: true,                                              // X-Request-Id on every response
    trustProxy: 1,                                                // ONLY if exactly one reverse proxy is in front
    cors: { origin: ["https://app.example.com"], credentials: true },
    bodyLimit: "100kb",
  });

  app.use(createHealthRouter({ checks: {} }));                    // GET /healthz and GET /readyz

  const auth = createRouter();
  auth.post(
    "/login",
    createRateLimiterPreset("login"),                             // 5 failed attempts / 15 min per client
    ...validate(                                                  // 400 with { field, message }[] on failure
      body("email").isEmail().normalizeEmail(),
      body("password").isString().notEmpty(),
    ),
    async (req, res) => {
      const { email, password } = req.body as { email: string; password: string };
      const user = users.get(email);
      const valid = user ? await verifyPassword(password, user.passwordHash) : false;
      if (!user || !valid) throw new UnauthorizedError("Invalid credentials");

      const token = signToken({ sub: user.id, email: user.email }, jwtSecret, { expiresIn: "15m" });
      sendSuccess(res, { message: "Logged in", data: { token } });
    },
  );

  const api = createRouter();
  api.get("/me", jwtAuth({ secret: jwtSecret }), (req, res) => {
    sendSuccess(res, { message: "Current user", data: req.user });
  });

  app.use("/auth", auth);
  app.use("/api", api);

  app.use(notFoundHandler);   // unknown routes -> 404 through the error pipeline
  app.use(errorHandler);      // always last

  await bootstrap(app, { port: Number(process.env.PORT) });   // safety nets + listen + graceful shutdown
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
```

Run it:

```bash
npx tsx server.ts
# Server running on port 3000
```

## 4. Try it

```bash
# Liveness (also returns X-Request-Id because requestId is on)
curl -i localhost:3000/healthz
# HTTP/1.1 200 OK
# {"status":"ok"}

# Validation failure
curl -s -X POST localhost:3000/auth/login -H 'content-type: application/json' -d '{"email":"nope"}'
# {"success":false,"message":"The request payload is invalid","errors":[{"field":"email","message":"Invalid value"},
#   {"field":"password","message":"Invalid value"},{"field":"password","message":"Invalid value"}]}

# Wrong password
curl -s -X POST localhost:3000/auth/login -H 'content-type: application/json' \
  -d '{"email":"demo@example.com","password":"wrong"}'
# {"success":false,"message":"Invalid credentials"}

# Log in and call a protected route
TOKEN=$(curl -s -X POST localhost:3000/auth/login -H 'content-type: application/json' \
  -d '{"email":"demo@example.com","password":"correct-horse-battery"}' | sed 's/.*"token":"\([^"]*\)".*/\1/')

curl -s localhost:3000/api/me -H "Authorization: Bearer $TOKEN"
# {"success":true,"message":"Current user","data":{"sub":"1","email":"demo@example.com","iat":...,"exp":...}}

# Missing token, unknown route
curl -s localhost:3000/api/me
# {"success":false,"message":"Missing authentication token"}
curl -s localhost:3000/nope
# {"success":false,"message":"Route GET /nope does not exist"}
```

Note the duplicated `password` message in the validation response: two validators failed on the same field. See
[`.bail()`](./05-validation.md#one-error-per-field-with-bail) to report only the first.

## 5. What you got without writing it

| Concern | Provided by |
|---|---|
| Security headers, API-only CSP | Helmet (default policy) |
| Cross-origin access limited to one origin | `cors` option |
| 100 kB body limit with a consistent `413`, `400` on malformed JSON | `bodyLimit` + error converters |
| Global 100 requests / 15 min per client | default `rateLimit` |
| Credential-guessing protection on login | `login` preset (only failures count) |
| Correlated request IDs | `requestId: true` |
| Uniform validation errors | `validate()` |
| Async errors reaching the error handler | `createApp()` / `createRouter()` (Express 4), native on Express 5 |
| Responses that never leak internals | `errorHandler` (fails closed) |
| `/healthz`, `/readyz` | `createHealthRouter()` |
| `SIGTERM`/`SIGINT` handling and crash-on-unhandled-rejection | `bootstrap()` |

## The same thing in JavaScript

There is no TypeScript-only behaviour; drop the annotations.

```js
const { createApp, createRouter, errorHandler, notFoundHandler, sendSuccess } = require("extruct");

const app = createApp();
const api = createRouter();
api.get("/hello", async (_req, res) => sendSuccess(res, { message: "Hello" }));

app.use("/api", api);
app.use(notFoundHandler);
app.use(errorHandler);
app.listen(3000);
```

## A suggested layout

Extruct does not require any structure. One layout that works well:

```
src/
  server.ts            loadEnv, create the app, bootstrap
  app.ts               buildApp(): createApp + routers + notFound + errorHandler (importable by tests)
  config.ts            reads and validates process.env once
  modules/
    auth/              routes.ts, rules.ts (validation chains), service.ts
    users/             routes.ts, rules.ts, repository.ts
  errors.ts            your registerErrorConverter(...) calls
```

Keeping `buildApp()` separate from `bootstrap()` lets tests import the app without opening a port
([Testing](./15-testing.md)).

## Next steps

- Understand what `createApp()` mounted and in which order: [Core concepts](./03-core-concepts.md).
- Tune every option: [Configuration reference](./04-configuration.md).
- Add validation to your own routes: [Validation](./05-validation.md).
- Go to production: [Deployment](./16-deployment.md).

Next: [Core concepts](./03-core-concepts.md).
