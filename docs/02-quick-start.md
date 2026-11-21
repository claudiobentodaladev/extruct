# 2. Quick start

The complete, tested version of this example is [`examples/quickstart.ts`](../examples/quickstart.ts).

```ts
import {
  BadRequestError,
  bootstrap,
  body,
  createApp,
  createHealthRouter,
  createRouter,
  errorHandler,
  jwtAuth,
  loadEnv,
  notFoundHandler,
  rateLimitPresets,
  createRateLimiterPreset,
  sendSuccess,
  signToken,
  validate,
} from "extruct";

loadEnv({ required: ["PORT", "JWT_SECRET"] });
const jwtSecret = process.env.JWT_SECRET!;

const app = createApp({
  requestId: true,                          // X-Request-Id on every response
  trustProxy: 1,                            // ONLY if you run behind exactly one reverse proxy
  cors: { origin: ["https://app.example.com"], credentials: true },
  bodyLimit: "100kb",
});

app.use(createHealthRouter({ checks: { /* name: () => pingYourDependency() */ } }));

const auth = createRouter();
auth.post(
  "/login",
  createRateLimiterPreset("login"),         // 5 failed attempts / 15 min per client
  ...validate(body("email").isEmail(), body("password").isString().notEmpty()),
  async (req, res) => {
    const { email, password } = req.body as { email: string; password: string };
    // look the user up with YOUR data layer, then verifyPassword(password, user.passwordHash)
    if (password !== "demo") throw new BadRequestError("Invalid credentials");
    sendSuccess(res, { message: "Logged in", data: { token: signToken({ sub: email }, jwtSecret, { expiresIn: "15m" }) } });
  },
);

const api = createRouter();
api.get("/me", jwtAuth({ secret: jwtSecret }), (req, res) => {
  sendSuccess(res, { message: "Current user", data: req.user });
});

app.use("/auth", auth);
app.use("/api", api);

app.use(notFoundHandler);
app.use(errorHandler);                      // always last

void bootstrap(app, { port: Number(process.env.PORT) });
```

What you get without writing it: security headers, body limits with consistent `413`s, a global rate limit, correlated
request IDs, async errors reaching the error handler (Express 4), JSON error responses that never leak internals,
liveness/readiness endpoints, and graceful shutdown.

Run the same thing in JavaScript by dropping the type annotations; there is no TypeScript-only behaviour.

```js
const { createApp, errorHandler, notFoundHandler } = require("extruct");

const app = createApp();
app.get("/", async (_req, res) => res.json({ ok: true }));
app.use(notFoundHandler);
app.use(errorHandler);
app.listen(3000);
```

Next: [Core concepts](./03-core-concepts.md).
