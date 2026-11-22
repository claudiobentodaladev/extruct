# 12. Deployment and production recommendations

## Checklist

1. `NODE_ENV=production`. It selects secure session cookies, the `combined` access log and the session-secret length check, and keeps stack traces out of responses.
2. **`trustProxy` set to your real number of proxy hops**, verified with a spoofed `X-Forwarded-For` ([Security](./05-security.md#trust-proxy)).
3. CORS: an explicit allowlist, or none. Credentials only with an allowlist.
4. Sessions: a **production store**, a strong secret from the environment (32+ chars), `secure` cookies (needs TLS and correct `trustProxy`). CSRF if you use cookies.
5. Rate limiting with a **shared store** if you run more than one instance; decide `fail-closed` vs `fail-open` consciously; separate limiters for login, registration, password reset.
6. Body limits at both layers: `bodyLimit`/upload `limits` in the app, `client_max_body_size` (or equivalent) at the proxy.
7. Health checks for your orchestrator; graceful shutdown; request IDs in logs.
8. Interactive docs off or protected.
9. Secrets in a secret manager; JWT secrets and session secrets independent and rotatable.
10. Run `npm audit` and keep dependencies current; Extruct pins nothing beyond semver ranges.

## Health checks

```ts
import { createHealthRouter } from "extruct";

let draining = false;
app.use(createHealthRouter({
  checks: {
    database: () => db.ping(),           // throws/rejects/returns false => down; each check has a timeout (default 3 s)
    cache: async () => (await redis.ping()) === "PONG",
  },
  isReady: () => !draining,
  exposeDetails: false,                  // true adds { checks: { database: "up", ... } }; never includes error messages
}));
```

`/healthz` (liveness) is always `200 {"status":"ok"}`. `/readyz` (readiness) runs your checks in parallel and answers `200` or `503`. Both send
`Cache-Control: no-store`. Extruct ships no database-specific checks. Health routes are mounted after `createApp()`, so the global rate limiter sees them. If your platform probes frequently, exempt them:
`createApp({ rateLimit: { skip: (req) => req.path === "/healthz" || req.path === "/readyz" } })`.

## Request IDs

```ts
const app = createApp({ requestId: { trustIncoming: false } });     // or true
// req.requestId, res.locals.requestId, response header X-Request-Id; morgan token :id is registered
createErrorHandler({ includeRequestId: true });
```

`trustIncoming: true` accepts an inbound id only if it matches `[A-Za-z0-9][A-Za-z0-9._:-]{0,127}` (or your `validate`); everything else is replaced. Enable it
only behind a gateway you control, since clients could otherwise choose the identifiers in your logs.

## Graceful shutdown

`bootstrap()`/`startServer()` handle `SIGTERM`/`SIGINT`: stop accepting connections, run `onShutdown`, exit, or force-exit after `forceShutdownTimeoutMs` (10 s).
Flip your readiness flag first so the load balancer stops sending traffic before the server closes.

## Express 4 and Express 5

Both majors are supported (`peerDependencies: express >=4.18 <6`) and the **same test suite runs against each** (`npm test` and `npm run test:express5`).

- Express 4: instances created by `createApp()`/`createRouter()` are patched to forward async errors. No prototype is touched, mounted routers/sub-apps are
  left alone, and error handlers keep their arity of 4.
- Express 5: no wrapping at all; Express handles rejected promises, so `next(err)` is never called twice. `asyncHandler()` is a no-op.
- The request sanitizer assigns copies, which works with Express 5's read-only `req.query`; `hpp` and the rest of the stack are exercised on both.
- Types: the declarations are checked against `@types/express@4`. Using them with `@types/express@5` has not been verified.

## Reverse proxies and platforms

Terminate TLS at the proxy, forward `X-Forwarded-For` and `X-Forwarded-Proto`, set `trustProxy` to the hop count, and make sure the proxy **overwrites**
(not appends client-supplied) forwarding headers. Cloud platforms differ in the number of hops; measure instead of assuming.

Next: [Migration guides](./13-api-reference.md).
