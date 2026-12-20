# 10. Rate limiting

`createRateLimiter()` wraps [`express-rate-limit`](https://github.com/express-rate-limit/express-rate-limit) (v8). Extruct does
not implement any counting algorithm; it adds error-pipeline integration, store-failure handling, presets and key helpers.

```ts
import { createRateLimiter } from "extruct";
app.use(createRateLimiter({ windowMs: 60_000, limit: 100 }));
```

Without options: 100 requests per 15 minutes per client IP, standard `RateLimit-*` headers (not legacy `X-RateLimit-*`).

## Two layers

| Layer | Where | Purpose |
|---|---|---|
| **Global** | `createApp({ rateLimit })`, on by default | Flood guard for the whole app. Mounted before body parsing and sessions, so rejected clients cost almost nothing. |
| **Per endpoint** | `createRateLimiterPreset(...)` / `createRateLimiter(...)` on routes | Brute-force guards for login, registration, password reset; limits for expensive routes. |

Both count independently: a request to `/auth/login` increments the global counter *and* the login counter.

## What clients see

Verified with `limit: 2, windowMs: 60000`:

| Request | Status | Headers |
|---|---|---|
| 1st | 200 | `RateLimit-Policy: 2;w=60`, `RateLimit-Limit: 2`, `RateLimit-Remaining: 1`, `RateLimit-Reset: 60` |
| 2nd | 200 | `RateLimit-Remaining: 0` |
| 3rd | **429** | same `RateLimit-*` headers plus `Retry-After: 60` |

The 429 body goes through your error handler: `{"success":false,"message":"Too many requests, please try again later"}`
(`TooManyRequestsError`, code `TOO_MANY_REQUESTS`). `Retry-After` is the number of seconds until the window resets (at least 1).
Because the limiter runs after CORS, browsers can read these responses; expose the headers with CORS `exposedHeaders` if your frontend
needs `RateLimit-*` or `Retry-After`.

## Options

All native `express-rate-limit` options are accepted with their native types (`windowMs`, `limit` (number or function),
`standardHeaders`, `legacyHeaders`, `keyGenerator`, `skip`, `skipSuccessfulRequests`, `skipFailedRequests`, `store`,
`requestPropertyName`, `validate`, ...), except these, which Extruct owns:

| Option | Default | Behaviour |
|---|---|---|
| `message` | `"Too many requests, please try again later"` | Message of the `TooManyRequestsError`. |
| `handler` | forwards `TooManyRequestsError` | Native handler signature. Call `next(error)` to stay in the pipeline. |
| `onStoreError` | `"fail-closed"` | See [When the store fails](#when-the-store-fails). |

Defaults applied by Extruct: `windowMs` 15 minutes, `limit` 100, `standardHeaders: true`, `legacyHeaders: false`. `statusCode` and
`passOnStoreError` are not accepted (use `message` / `onStoreError`).

### Useful native options

```ts
createRateLimiter({
  limit: (req) => (req.user ? 1000 : 100),                    // dynamic limit (may be async)
  skip: (req) => req.path === "/healthz" || req.ip === "10.0.0.5",
  skipSuccessfulRequests: true,                               // count failures only (what the login preset does)
  skipFailedRequests: false,
  keyGenerator: (req) => req.get("x-api-key") ?? ipBasedKey(req),
  requestPropertyName: "rateLimit",                           // req.rateLimit = { limit, used, remaining, resetTime }
});
```

## Distributed limiting

The default store is **in memory and per process**: with N instances, a client effectively gets N times the limit, and counters reset
on restart. That is fine for local development and a single instance. For several instances (or a cluster, or serverless
replicas) use a shared store.

```ts
import { createClient } from "redis";
import { RedisStore } from "rate-limit-redis";          // npm install rate-limit-redis redis
import { createApp, createRateLimiter } from "extruct";

const redis = createClient({ url: process.env.REDIS_URL });
await redis.connect();

const app = createApp({
  trustProxy: 1,
  rateLimit: {
    limit: 300,
    windowMs: 60_000,
    store: new RedisStore({ sendCommand: (...args: string[]) => redis.sendCommand(args), prefix: "rl:global:" }),
  },
});
```

Any object implementing `express-rate-limit`'s `Store` interface works (`RateLimitStore` is that type), so you can write your own
over another database. Use **one store instance with its own `prefix` per limiter**, otherwise different limiters share counters.

> Extruct's automated tests verify the shared-store contract with a test store used by several app instances (counters shared,
> failure modes, recovery). They do **not** run against a live Redis. The Redis snippet above is the documented usage pattern of
> `rate-limit-redis`.

## When the store fails

| `onStoreError` | Result |
|---|---|
| `"fail-closed"` (default) | `503` with code `RATE_LIMITER_UNAVAILABLE` through the error pipeline (original error as `cause`, never in the response). No request is served unlimited. |
| `"fail-open"` | The request proceeds without counting. Availability over protection: use it only when an outage must not take the API down and you accept the risk. |

Verified with a store that always throws: `fail-closed` answers `503 {"success":false,"message":"Rate limiting is temporarily
unavailable"}`; `fail-open` answers `200` (and `express-rate-limit` logs `error from store, allowing request without rate-limiting`).
Counting resumes automatically when the store recovers.

Rule of thumb: `fail-closed` for authentication and anything abuse-sensitive; `fail-open` only for low-risk, availability-critical
reads. You can choose per limiter.

## Per-endpoint strategies

```ts
import { createRateLimiterPreset, createRateLimiter, rateLimitPresets, userKeyGenerator } from "extruct";

app.use("/api", createRateLimiterPreset("global"));
app.post("/auth/login", createRateLimiterPreset("login"), loginHandler);                       // 5 failed attempts / 15 min
app.post("/auth/register", createRateLimiterPreset("register"), registerHandler);              // 5 / hour
app.post("/auth/forgot-password", createRateLimiterPreset("passwordReset"), forgotHandler);    // 3 / hour
app.delete("/account", createRateLimiterPreset("sensitive", { limit: 2 }), deleteAccount);     // override any field
```

| Preset | Window | Limit | Notes |
|---|---|---|---|
| `global` | 15 min | 100 | |
| `public` | 1 min | 60 | |
| `auth` | 15 min | 20 | |
| `login` | 15 min | 5 | `skipSuccessfulRequests: true` (only failures count) |
| `register` | 1 h | 5 | |
| `passwordReset` | 1 h | 3 | |
| `sensitive` | 1 h | 10 | |

They are starting points; tune them to your traffic. `rateLimitPresets` is exported if you want to read or spread them
(`createRateLimiter({ ...rateLimitPresets.login, store })`). `RateLimitPresetName` is the union of the preset names.

Verified for `login`: five failing responses (`401`) are served, the sixth attempt is answered `429`.

> Presets do not set a `store`. On more than one instance, pass your shared store in `overrides`:
> `createRateLimiterPreset("login", { store: new RedisStore({ ..., prefix: "rl:login:" }) })`.

### By IP vs by user

```ts
// IP (default): mount anywhere. Correct client IPs require trustProxy to be configured correctly.
app.use(createRateLimiter({ limit: 100 }));

// Per authenticated user, falling back to the IP for anonymous callers. Mount AFTER authentication.
app.use(
  "/api",
  sessionAuth<AppUser>(),
  createRateLimiter({ limit: 1000, keyGenerator: userKeyGenerator<AppUser>((user) => user.id) }),
);
```

`userKeyGenerator(getId, { prefix? })` returns `user:<id>` (prefix default `"user"`), or `ip:<address>` when there is no user or the id
is empty. `ipBasedKey(req)` is the IP key used by default. Both use `express-rate-limit`'s IPv6-aware `ipKeyGenerator`, so one IPv6
client cannot dodge limits by rotating addresses inside its subnet.

### Other keys

```ts
// Login attempts per account AND IP, so one attacker cannot lock out everyone sharing an IP
createRateLimiterPreset("login", {
  keyGenerator: (req) => `${String(req.body?.email ?? "").toLowerCase()}|${ipBasedKey(req)}`,
});

// API keys
createRateLimiter({ limit: 1000, windowMs: 60_000, keyGenerator: (req) => req.get("x-api-key") ?? ipBasedKey(req) });
```

Limiters keyed on the request body must run after the body parser (`createApp()` mounts it before your routes). Keep keys short and
normalised; never use unbounded user input as a key without hashing or truncating it.

## IP identification and proxies

The limiter keys on `req.ip`, which Express derives from `X-Forwarded-For` **only for hops you trust** (`trustProxy`). A
client-supplied header cannot choose its own key unless you trust it. With the wrong hop count, either everyone shares the proxy's
IP (too few) or clients can spoof (too many): see [Security](./06-security.md#trust-proxy). `express-rate-limit` logs a validation
warning when it sees `X-Forwarded-For` while `trust proxy` is off.

## Exempting routes

```ts
createApp({ rateLimit: { skip: (req) => req.path === "/healthz" || req.path === "/readyz" } });
```

Health routes mounted after `createApp()` pass through the global limiter; exempt them if probes are frequent or share an IP.

## Testing

```ts
const app = createApp({ morgan: false, rateLimit: { limit: 2, windowMs: 60_000 } });   // fresh app = fresh counters
```

In tests of other features, set `rateLimit: false` so counters never interfere ([Testing](./15-testing.md)).

Next: [File uploads](./11-file-uploads.md).
