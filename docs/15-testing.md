# 15. Testing your app

Extruct apps are plain Express apps, so any HTTP test tool works. The examples use [Vitest](https://vitest.dev) and
[supertest](https://github.com/ladjs/supertest); Jest works the same way.

## Make the app importable

Separate building the app from starting the server so tests never open a port:

```ts
// app.ts
import { createApp, createRouter, errorHandler, notFoundHandler } from "extruct";

export function buildApp(overrides: Parameters<typeof createApp>[0] = {}) {
  const app = createApp({ ...overrides });
  const api = createRouter();
  // ... routes
  app.use("/api", api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

// server.ts
import { bootstrap } from "extruct";
import { buildApp } from "./app";
void bootstrap(buildApp(), { port: 3000 });
```

## Quiet, isolated test configuration

```ts
const app = buildApp({ morgan: false, rateLimit: false });
```

| Option | Why in tests |
|---|---|
| `morgan: false` | No access-log noise |
| `rateLimit: false` | Counters never leak between tests (or build a fresh app per test) |
| `requestId: true` | Assert the `X-Request-Id` header and bodies when you use it |

Build a fresh app per test (or per file) when a test depends on counters, sessions or stores.

## Basics

```ts
import request from "supertest";
import { describe, expect, it } from "vitest";

describe("GET /api/orders/:id", () => {
  it("returns 404 with the standard error shape", async () => {
    const res = await request(buildApp({ morgan: false, rateLimit: false })).get("/api/orders/nope");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, message: "Order not found" });
  });
});
```

Silence the default unexpected-error log in tests that deliberately throw: `createErrorHandler({ onUnexpectedError: () => {} })`.

## Authentication

### JWT

```ts
import { signToken } from "extruct";
const secret = "t".repeat(32);

const token = signToken({ sub: "1", role: "admin" }, secret, { expiresIn: "5m" });
await request(app).get("/api/me").set("Authorization", `Bearer ${token}`).expect(200);
await request(app).get("/api/me").expect(401);
await request(app).get("/api/me").set("Authorization", "Bearer garbage").expect(401);
await request(app).get("/api/me").set("Authorization", `Bearer ${signToken({ sub: "1" }, secret, { expiresIn: -10 })}`).expect(401);   // expired
```

### Sessions

Use an **agent**, which keeps cookies between requests:

```ts
const agent = request.agent(app);
await agent.get("/me").expect(401);
await agent.post("/login").send({ email, password }).expect(200);
await agent.get("/me").expect(200);
await agent.post("/logout").expect(200);
await agent.get("/me").expect(401);
```

A session secret in tests only needs to be non-empty (and 32+ characters if `NODE_ENV=production`).

### CSRF

```ts
const agent = request.agent(app);
const { body } = await agent.get("/csrf-token");
await agent.post("/act").expect(403);
await agent.post("/act").set("X-CSRF-Token", body.csrfToken).expect(200);
```

Remember to enable `cookieParser: {}` in the test app too.

## Validation

```ts
const res = await request(app).post("/users").send({ email: "nope" });
expect(res.status).toBe(400);
expect(res.body.errors).toContainEqual({ field: "email", message: "Invalid value" });
```

## Rate limits

```ts
const app = buildApp({ morgan: false, rateLimit: { limit: 2, windowMs: 60_000 } });
await request(app).get("/api/x").expect(200);
await request(app).get("/api/x").expect(200);
const blocked = await request(app).get("/api/x").expect(429);
expect(blocked.headers["retry-after"]).toBeDefined();
```

To test store failure behaviour, pass a store whose `increment` throws and assert `503` (`fail-closed`) or `200` (`fail-open`).
`express-rate-limit`'s `validate: false` silences its configuration warnings for fake stores.

## Uploads

```ts
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);

await request(app).post("/avatar").attach("avatar", png, { filename: "me.png", contentType: "image/png" }).expect(201);
await request(app).post("/avatar").attach("avatar", Buffer.from("not an image"), { filename: "me.png", contentType: "image/png" }).expect(415);
await request(app).post("/avatar").field("title", "x").expect(400);                                // missing required file
```

With disk storage point `destination` at a temp directory (`os.tmpdir()` + `fs.mkdtemp`) and delete it in `afterAll`.

## Health

```ts
await request(app).get("/healthz").expect(200, { status: "ok" });
await request(app).get("/readyz").expect(503);                       // when a check fails
```

## Testing on Express 4 and Express 5

Extruct's own suite runs the same tests against both majors by aliasing `express` to an Express 5 install. A Vitest setup:

```jsonc
// package.json devDependencies
{ "express": "^4.22.0", "express5": "npm:express@^5.3.0" }
```

```ts
// vitest.express5.config.mts
import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: { alias: { express: "express5" } },
  test: { include: ["test/**/*.test.ts"], server: { deps: { inline: [/src\//] } } },
});
```

```bash
vitest run                                              # Express 4
vitest run --config vitest.express5.config.mts          # Express 5
```

Things that differ and are worth covering: sanitized `req.query` values (use `matchedData`), async errors from `app.route()` handlers,
and error-handler arity.

Next: [Deployment](./16-deployment.md).
