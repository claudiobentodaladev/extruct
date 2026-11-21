# 8. Rate limiting

`createRateLimiter()` wraps [`express-rate-limit`](https://github.com/express-rate-limit/express-rate-limit) (v8). Extruct does
not implement any counting algorithm; it adds error-pipeline integration, failure handling, presets and key helpers.

```ts
import { createRateLimiter } from "expressix";
app.use(createRateLimiter({ windowMs: 60_000, limit: 100 }));
```

Without options: 100 requests per 15 minutes per client IP, standard `RateLimit-*` headers (not legacy `X-RateLimit-*`).
The existing `{ windowMs, limit }` call keeps working.

## Options

All native `express-rate-limit` options are accepted with their native types (`windowMs`, `limit` (number or function), `standardHeaders`,
`legacyHeaders`, `keyGenerator`, `skip`, `skipSuccessfulRequests`, `skipFailedRequests`, `store`, `requestPropertyName`, `validate`,
...), except these, which Extruct owns:

| Option | Default | Behaviour |
|---|---|---|
| `message` | `"Too many requests, please try again later"` | Message of the `TooManyRequestsError`. |
| `handler` | forwards `TooManyRequestsError` | Native handler signature. Call `next(error)` to stay in the pipeline. |
| `onStoreError` | `"fail-closed"` | See below. |

Rejections flow through your error handler as `TooManyRequestsError` (status 429, code `TOO_MANY_REQUESTS`) and the response carries
`Retry-After` (seconds until the window resets).

## Distributed limiting

The default store is **in memory and per process**: with N instances, a client effectively gets N times the limit, and counters reset
on restart. That is fine for local development and a single instance. For several instances use a shared store.

```ts
import { createClient } from "redis";
import { RedisStore } from "rate-limit-redis";          // npm install rate-limit-redis redis
import { createApp, createRateLimiter } from "expressix";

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

Any object implementing `express-rate-limit`'s `Store` interface works, so you can write your own (for example over another database).
Use **one store instance with its own `prefix` per limiter**, otherwise different limiters share counters.

> Extruct's automated tests verify the shared-store contract with a test store used by several app instances (counters shared, failure
> modes, recovery). They do **not** run against a live Redis. The Redis snippet above is the documented usage pattern of `rate-limit-redis`.

## When the store fails

| `onStoreError` | Result |
|---|---|
| `"fail-closed"` (default) | `503` with code `RATE_LIMITER_UNAVAILABLE` through the error pipeline (original error as `cause`, never in the response). No request is served unlimited. |
| `"fail-open"` | The request proceeds without counting. Availability over protection: use it only when an outage must not take the API down and you accept the risk. |

Counting resumes automatically when the store recovers.

## Per-endpoint strategies

```ts
import { createRateLimiterPreset, createRateLimiter, rateLimitPresets, userKeyGenerator } from "expressix";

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

They are starting points; tune them to your traffic. `rateLimitPresets` is exported if you want to read or spread them.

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

`ipBasedKey` and `userKeyGenerator` use `express-rate-limit`'s IPv6-aware `ipKeyGenerator`, so one IPv6 client cannot dodge limits by
rotating addresses inside its subnet.

## IP identification and proxies

The limiter keys on `req.ip`, which Express derives from `X-Forwarded-For` **only for hops you trust** (`trustProxy`). A client-supplied
header cannot choose its own key unless you trust it. With the wrong hop count, either everyone shares the proxy's IP (too few) or
clients can spoof (too many): see [Security](./05-security.md#trust-proxy). `express-rate-limit` logs a validation warning when it
sees `X-Forwarded-For` while `trust proxy` is off.

Next: [File uploads](./09-file-uploads.md).
