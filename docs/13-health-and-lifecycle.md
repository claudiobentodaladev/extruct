# 13. Health checks and server lifecycle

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

| Endpoint | Purpose | Behaviour |
|---|---|---|
| `GET /healthz` | **Liveness**: is the process responsive? | Always `200 {"status":"ok"}` while the event loop runs. Does not call your checks. |
| `GET /readyz` | **Readiness**: should it receive traffic? | Runs your checks in parallel; `200 {"status":"ok"}` or `503 {"status":"unavailable"}`. |

Both send `Cache-Control: no-store`. Extruct ships no database-specific checks; you supply functions.

### Options (`HealthOptions`)

| Option | Default | Meaning |
|---|---|---|
| `livenessPath` | `"/healthz"` | |
| `readinessPath` | `"/readyz"` | |
| `checks` | none | `Record<string, () => unknown \| Promise<unknown>>` |
| `timeoutMs` | `3000` | Per check; a slower check counts as down |
| `exposeDetails` | `false` | Include the per-check status map in the readiness body |
| `isReady` | none | Return `false` to report not-ready (for example while draining) |

A check is **down** when it throws, rejects, returns `false`, or exceeds `timeoutMs`; anything else (including `undefined`) is **up**.
Error messages are never included in responses.

Captured responses:

| Case | Status | Body |
|---|---|---|
| Liveness | 200 | `{"status":"ok"}` |
| `database` up, `cache` returns `false`, `exposeDetails: true` | 503 | `{"status":"unavailable","checks":{"database":"up","cache":"down"}}` |
| A check slower than `timeoutMs` | 503 | `{"status":"unavailable","checks":{"slow":"down"}}` |
| `isReady: () => false` | 503 | `{"status":"unavailable"}` (checks are not run) |
| All checks up, `exposeDetails: false` | 200 | `{"status":"ok"}` |

Keep `exposeDetails` off on public endpoints: it reveals your dependency topology.

### Placement and rate limiting

Health routes are mounted by you after `createApp()`, so the global rate limiter and request-ID middleware apply to them. Exempt
frequent probes:

```ts
createApp({ rateLimit: { skip: (req) => req.path === "/healthz" || req.path === "/readyz" } });
```

If the platform probes from outside, restrict who can reach these paths at the proxy.

### Kubernetes and Docker

```yaml
livenessProbe:  { httpGet: { path: /healthz, port: 3000 }, periodSeconds: 10, failureThreshold: 3 }
readinessProbe: { httpGet: { path: /readyz,  port: 3000 }, periodSeconds: 5,  failureThreshold: 2 }
startupProbe:   { httpGet: { path: /readyz,  port: 3000 }, periodSeconds: 2,  failureThreshold: 30 }
```

```dockerfile
HEALTHCHECK --interval=15s --timeout=3s --retries=3 CMD node -e "fetch('http://localhost:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
```

Do not let liveness depend on a database: a database outage would make the orchestrator restart healthy processes. Put dependencies
in readiness only.

## Server lifecycle

`bootstrap()` is the one-call way to start a server safely; `startServer()` and `registerProcessSafetyNets()` are the pieces it is
built from.

```ts
import { bootstrap } from "extruct";

await bootstrap(app, {
  port: 3000,
  host: "0.0.0.0",                                   // default
  onBeforeStart: async () => { await db.connect(); },
  onShutdown: async () => { await db.disconnect(); },
  forceShutdownTimeoutMs: 10_000,                    // default
});
```

```ts
interface BootstrapOptions {
  port: number;
  host?: string;                                     // default "0.0.0.0"
  onBeforeStart?: () => Promise<void> | void;
  onShutdown?: () => Promise<void> | void;
  forceShutdownTimeoutMs?: number;                   // default 10_000
}
function bootstrap(app: Express, options: BootstrapOptions): Promise<Server>;
```

What `bootstrap` does, in order:

1. `registerProcessSafetyNets()`: on `unhandledRejection` and `uncaughtException` it logs the error and **exits with code 1**, rather
   than continuing in a corrupted state. Your orchestrator restarts the process.
2. Awaits `onBeforeStart` (connect to the database, warm caches, run migrations). If it throws, the returned promise rejects; because
   the safety nets are already registered and the rejection is usually unhandled, the process logs and exits with code 1. Handle it
   explicitly if you prefer your own message (as `main().catch(...)` does in the [quick start](./02-quick-start.md)).
3. `startServer(app, options)`: `app.listen(port, host)`, logs `Server running on port <port>`, and wires graceful shutdown.
4. Returns the Node `http.Server`, so you can tune timeouts.

### Graceful shutdown

On `SIGTERM` or `SIGINT`:

1. Logs `<signal> received: shutting down gracefully`.
2. Starts a force-exit timer (`forceShutdownTimeoutMs`, unref'd) that exits with code `1` if shutdown hangs.
3. Calls `server.close()`: the server stops accepting new connections and waits for in-flight requests to finish.
4. When closed, awaits `onShutdown` (close database pools, flush logs) and exits with code `0`.

Points to be aware of:

- `server.close()` waits for open connections. Long-lived keep-alive connections can delay closing until the force timeout; on Node 18
  `close()` does not close idle keep-alive sockets (Node 19 and later does). The force timeout is the backstop; size it to your
  longest legitimate request.
- If `onShutdown` throws, that is an unhandled rejection, which (with the safety nets) exits with code `1`. Catch errors inside it
  if you want exit code `0`.
- Set your orchestrator's grace period (for example Kubernetes `terminationGracePeriodSeconds`) **longer** than
  `forceShutdownTimeoutMs`.
- Stopping new connections happens immediately on the signal. If a load balancer needs time to notice that the instance is going
  away, use a platform pre-stop delay (for example a Kubernetes `preStop` sleep) so the process keeps serving while it is removed
  from rotation. A readiness flag (`isReady`) lets *you* report not-ready, but `bootstrap` closes the listener right away and does not
  insert a delay.

```yaml
lifecycle:
  preStop: { exec: { command: ["sleep", "5"] } }
terminationGracePeriodSeconds: 30
```

### Tuning the server

```ts
const server = await bootstrap(app, { port: 3000 });
server.keepAliveTimeout = 65_000;     // above your load balancer's idle timeout (commonly 60 s)
server.headersTimeout = 66_000;       // must be higher than keepAliveTimeout
server.requestTimeout = 30_000;
```

### Using the pieces

```ts
import { registerProcessSafetyNets, startServer } from "extruct";

registerProcessSafetyNets();
const server = startServer(app, { port: 3000, onShutdown: () => db.disconnect() });
```

Use `startServer` directly when you need no pre-start step, or when you wrap the server yourself (for example to attach WebSockets to
the returned `http.Server`).

### Do I need `bootstrap`?

No. `app.listen()` works. You lose the safety nets and graceful shutdown, which matter in containers and orchestrators.

Next: [TypeScript](./14-typescript.md).
