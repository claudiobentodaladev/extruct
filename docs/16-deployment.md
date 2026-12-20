# 16. Deployment and production recommendations

## Checklist

1. `NODE_ENV=production`. It selects secure session cookies, the `combined` access log and the session-secret length check, and keeps stack traces out of responses.
2. **`trustProxy` set to your real number of proxy hops**, verified with a spoofed `X-Forwarded-For` ([Security](./06-security.md#trust-proxy)).
3. CORS: an explicit allowlist, or none. Credentials only with an allowlist.
4. Sessions: a **production store**, a strong secret from the environment (32+ chars), `secure` cookies (needs TLS and correct `trustProxy`). CSRF if you use cookies ([CSRF](./07-csrf.md)).
5. Rate limiting with a **shared store** if you run more than one instance; decide `fail-closed` vs `fail-open` consciously; separate limiters for login, registration, password reset.
6. Body limits at both layers: `bodyLimit`/upload `limits` in the app, `client_max_body_size` (or equivalent) at the proxy.
7. Health checks for your orchestrator; graceful shutdown; request IDs in logs.
8. Secrets in a secret manager; JWT secrets and session secrets independent and rotatable.
9. Run `npm audit` and keep dependencies current; Extruct pins nothing beyond semver ranges.

## Environment variables

| Variable | Used for |
|---|---|
| `NODE_ENV=production` | Cookie `secure`, morgan format, secret-length check, stack hiding |
| `PORT` | Your `bootstrap` port |
| `SESSION_SECRET` (+ `_PREVIOUS`) | Sessions; 32+ characters; rotate by array |
| `JWT_SECRET` | JWT signing; independent from the session secret |
| `CSRF_SECRET` | CSRF token signing |
| `REDIS_URL` / `DATABASE_URL` | Your stores (rate limiter, sessions, data) |
| `TRUST_PROXY` | Your own variable mapped to `trustProxy` ([example](./04-configuration.md#reading-configuration-from-the-environment)) |

Validate them at startup with [`loadEnv({ required })`](./12-responses-and-utilities.md#environment-variables).

## Reverse proxies and platforms

Terminate TLS at the proxy, forward `X-Forwarded-For` and `X-Forwarded-Proto`, set `trustProxy` to the hop count, and make sure the
proxy **overwrites** (not appends client-supplied) forwarding headers. Cloud platforms differ in the number of hops; measure instead
of assuming.

### nginx (single proxy in front of Node)

```nginx
server {
  listen 443 ssl;
  server_name api.example.com;

  client_max_body_size 1m;                 # keep >= your largest upload limit; the app also enforces its own

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host              $host;
    proxy_set_header X-Real-IP         $remote_addr;
    proxy_set_header X-Forwarded-For   $remote_addr;      # overwrite: nginx is the edge, so do not trust client values
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 30s;
  }
}
```

With this setup use `trustProxy: 1` (or `"loopback"` when nginx runs on the same host). If nginx itself sits behind another
proxy or CDN, the hop count becomes 2 and `$proxy_add_x_forwarded_for` is appropriate, but then the outer layer must overwrite.

### Verifying the hop count

Temporarily add `app.get("/_debug/ip", (req, res) => res.json({ ip: req.ip, secure: req.secure }))` and call it through the real stack
with `curl -H "X-Forwarded-For: 1.2.3.4" https://api.example.com/_debug/ip`. You should see **your** address, not `1.2.3.4`, and
`secure: true`. Remove the route afterwards.

## Docker

```dockerfile
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build                                  # your build, e.g. tsc

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --retries=3 \
  CMD node -e "fetch('http://localhost:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
```

Notes: `bcrypt` is a native module; build and run on the same OS/libc family (the Debian-based images above avoid musl surprises).
Run the process directly (`node`), not through `npm start`, so `SIGTERM` reaches your app and graceful shutdown works.

## Kubernetes

```yaml
apiVersion: apps/v1
kind: Deployment
spec:
  template:
    spec:
      terminationGracePeriodSeconds: 30          # > forceShutdownTimeoutMs (10 s default) + preStop delay
      containers:
        - name: api
          image: registry.example.com/api:1.0.0
          env:
            - { name: NODE_ENV, value: production }
            - { name: TRUST_PROXY, value: "1" }
          envFrom: [{ secretRef: { name: api-secrets } }]
          ports: [{ containerPort: 3000 }]
          readinessProbe: { httpGet: { path: /readyz,  port: 3000 }, periodSeconds: 5 }
          livenessProbe:  { httpGet: { path: /healthz, port: 3000 }, periodSeconds: 10 }
          lifecycle:
            preStop: { exec: { command: ["sleep", "5"] } }
```

Details on probes and shutdown: [Health checks and lifecycle](./13-health-and-lifecycle.md).

## Several instances and clustering

| Concern | What you need |
|---|---|
| Rate limits | Shared store ([Rate limiting](./10-rate-limiting.md#distributed-limiting)) |
| Sessions | Shared session store |
| CSRF | Same `CSRF_SECRET` on every instance, plus shared sessions |
| JWT | Same verification key everywhere |
| Uploads on disk | Shared volume or object storage; local disks are per instance |
| Scheduled jobs | Run them in one place, not in every web instance |

Node's `cluster` module or PM2 cluster mode behaves like multiple instances: the in-memory limiter and the in-memory session store
are then wrong, not just inefficient.

## Logging and observability

- Access logs: `morgan` writes to stdout; collect with your platform. Use a custom format with `:id` for correlation
  ([Request IDs](./12-responses-and-utilities.md#request-ids)).
- Unexpected errors: route them to your logger/APM with `onUnexpectedError` ([Error handling](./09-error-handling.md#logging-unexpected-errors)).
- Do not log request bodies on authentication routes, and keep secrets out of URLs (morgan logs the query string).
- Alert on `5xx` rate, `RATE_LIMITER_UNAVAILABLE`, readiness failures and process restarts.

## Express 4 and Express 5

Both majors are supported (`peerDependencies: express >=4.18 <6`) and the **same test suite runs against each** (`npm test` and
`npm run test:express5`).

- Express 4: instances created by `createApp()`/`createRouter()` are patched to forward async errors. No prototype is touched, mounted
  routers/sub-apps are left alone, and error handlers keep their arity of 4. `app.route()` chains and `express.Router()` routers are
  not wrapped ([details](./03-core-concepts.md#what-is-not-wrapped-on-express-4)).
- Express 5: no wrapping at all; Express handles rejected promises, so `next(err)` is never called twice. `asyncHandler()` is a no-op.
- The request sanitizer assigns copies, which works with Express 5's read-only `req.query`; `hpp` and the rest of the stack are exercised on both.
- Validation: read query values through `matchedData(req)` so sanitized values are identical on both majors
  ([Validation](./05-validation.md#sanitizers-and-matcheddata)).
- Types: the declarations are checked against `@types/express@4`. Using them with `@types/express@5` has not been verified.

## Upgrading dependencies safely

Pin Extruct to a minor version while it is `0.x`, read the [changelog](../CHANGELOG.md) and [migration notes](./19-migration.md) for each
minor, run your suite against both Express majors if you support both, and keep `express-session`, `helmet`, `jsonwebtoken` and
`multer` current through Extruct's dependency ranges (`npm update` plus `npm audit`).

Next: [Recipes](./17-recipes.md).
