# 4. Configuration reference

All options of `createApp(options)`. "Native" means the option type is the one from the underlying package, so that package's
documentation applies in full. Every option is optional: `createApp()` with no arguments is a valid, safe API server.

## Summary

| Option | Type | Default | Notes |
|---|---|---|---|
| `cors` | native `CorsOptions` \| `false` | **not mounted** (same-origin only) | `origin: true`/`"*"` together with `credentials: true` throws at startup. |
| `helmet` | native Helmet options \| `false` | API policy ([below](#helmet)) | Passing your own object **replaces** Extruct's CSP override. |
| `json` | native `OptionsJson` \| `false` | `{ limit: bodyLimit }` | Your `limit` wins over `bodyLimit`. |
| `urlencoded` | native `OptionsUrlencoded` \| `false` | `{ extended: true, limit: bodyLimit }` | |
| `bodyLimit` | `string \| number` | `"100kb"` | Shorthand applied to both parsers. Oversized bodies answer `413`. |
| `cookieParser` | `{ secret?, options? }` \| `false` | not mounted | Required by [CSRF](./07-csrf.md) and signed cookies. |
| `session` | native `SessionOptions` \| `false` | not mounted | Hardened; `secret` is mandatory. |
| `hpp` | native `hpp` options \| `false` | enabled | |
| `compression` | native options \| `false` | enabled | |
| `rateLimit` | `RateLimiterOptions` \| `false` | `{ limit: 100, windowMs: 15 min }`, in-memory | See [Rate limiting](./10-rate-limiting.md). |
| `morgan` | format \| `false` | `"combined"` in production, `"dev"` otherwise | |
| `sanitize` | `boolean \| SanitizeRequestOptions` | **off** | `true` = remove `$`-prefixed keys and `__proto__` from `body` and `query`. |
| `trustProxy` | Express `trust proxy` value | **not set** (Express default `false`) | Never `true`; see [Security](./06-security.md#trust-proxy). |
| `requestId` | `boolean \| RequestIdOptions` | off | `true` = generate ids, never trust incoming ones. |
| `isProduction` | `boolean` | `NODE_ENV === "production"` | Affects session cookie defaults, morgan format and the secret-length check. |
| `passport` | `ConfigurePassportOptions` | not mounted | Strategies, (de)serialization, session mode. |

Passing `false` to any option that accepts it removes that middleware entirely.

## Options in detail

### `cors`

Off unless you pass options. With `{ origin: [...], credentials: true }` the `cors` package answers preflight requests and adds
`Access-Control-*` headers; requests from other origins get no `Access-Control-Allow-Origin`.

```ts
createApp({ cors: { origin: ["https://app.example.com"], credentials: true } });
```

Startup check: `credentials: true` combined with `origin: true` or `origin: "*"` throws
`Unsafe CORS configuration: ...`. More patterns (dynamic origins, public APIs) in [Security: CORS](./06-security.md#cors).

CORS runs *after* Helmet and *before* the rate limiter, so `429` responses carry CORS headers and a browser can read them.

### `helmet`

Default: every Helmet default, with the Content-Security-Policy overridden for JSON APIs:

```
default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

Helmet merges overrides into its own defaults, so the header actually sent also includes Helmet's remaining directives
(`font-src`, `img-src`, `object-src 'none'`, `script-src 'self'`, `script-src-attr 'none'`, `style-src`, `upgrade-insecure-requests`).
Effective headers on a default app (captured from a running instance):

```
content-security-policy: default-src 'none';base-uri 'none';font-src 'self' https: data:;form-action 'none';frame-ancestors 'none';img-src 'self' data:;object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' https: 'unsafe-inline';upgrade-insecure-requests
cross-origin-opener-policy: same-origin
cross-origin-resource-policy: same-origin
origin-agent-cluster: ?1
referrer-policy: no-referrer
strict-transport-security: max-age=31536000; includeSubDomains
x-content-type-options: nosniff
x-dns-prefetch-control: off
x-download-options: noopen
x-frame-options: SAMEORIGIN
x-permitted-cross-domain-policies: none
x-xss-protection: 0
```

Pass a Helmet options object to take over; pass `false` to disable Helmet. Because your object **replaces** Extruct's override,
you get plain Helmet defaults (including Helmet's default CSP) unless you set `contentSecurityPolicy` yourself. See
[Security: Helmet](./06-security.md#helmet-and-content-security-policy) for serving HTML.

`Strict-Transport-Security` is sent on every response. Browsers only honour it over HTTPS, but be aware of it if you test a
production-mode app over plain HTTP on a shared hostname.

### `json`, `urlencoded`, `bodyLimit`

`bodyLimit` (default `"100kb"`) is merged into both parsers; an explicit `limit` inside `json`/`urlencoded` wins. The default
URL-encoded parser uses `extended: true` (nested objects via `qs`).

```ts
createApp({ bodyLimit: "1mb" });                                 // both parsers
createApp({ json: { limit: "5mb" }, urlencoded: false });        // JSON only, bigger
createApp({ json: { strict: false, type: ["application/json", "application/*+json"] } });
```

Failures are uniform: oversized `413` (`PAYLOAD_TOO_LARGE`, message `The request body is too large`), malformed JSON `400`
(`MALFORMED_JSON`). Multipart bodies are not parsed here: use [`extruct/upload`](./11-file-uploads.md).

### `cookieParser`

```ts
createApp({ cookieParser: {} });                                           // parse cookies
createApp({ cookieParser: { secret: process.env.COOKIE_SECRET! } });       // also enables signed cookies
createApp({ cookieParser: { secret: [newSecret, oldSecret], options: { decode: decodeURIComponent } } });
```

Pass `{}` (any truthy object) to enable it. Required by [CSRF protection](./07-csrf.md); `express-session` itself reads its cookie
without cookie-parser.

### `session`

Native `express-session` options with hardening. `secret` is mandatory (string or array).

| Behaviour | Value |
|---|---|
| `resave` | `false` unless you set it |
| `saveUninitialized` | `false` unless you set it |
| `cookie.httpOnly` | `true` |
| `cookie.sameSite` | `"lax"` |
| `cookie.secure` | `true` in production, `false` otherwise |
| `cookie.maxAge` | 24 hours |
| Startup errors | missing/empty secret; production secret under 32 characters; `sameSite: "none"` without `secure: true` |
| Production warning | `EXTRUCT_MEMORY_SESSION_STORE` process warning when no `store` is given |

Everything you set explicitly wins (except the rejected combinations). The function that applies this is exported as
[`hardenSessionOptions`](./20-api-reference.md#hardensessionoptionsoptions-isproduction). Details and rotation in
[Security: cookies and sessions](./06-security.md#cookies-and-sessions).

### `hpp`

HTTP parameter pollution protection. With the defaults, a repeated query parameter keeps its **last** value
(`?a=1&a=2` gives `req.query.a === "2"`), so handlers never receive an unexpected array. Pass native `hpp` options (for example
`{ whitelist: ["tags"] }`) to let specific parameters stay arrays, or `false` to disable.

### `compression`

Native `compression` options. Enabled by default; `false` disables it (do this if a reverse proxy or CDN compresses for you).

### `rateLimit`

A global limiter mounted before body parsing. Default: 100 requests per 15 minutes per client IP, in memory, standard
`RateLimit-*` headers. Accepts all [`RateLimiterOptions`](./10-rate-limiting.md#options): `limit`, `windowMs`, `store`, `skip`,
`keyGenerator`, `onStoreError`, ...

```ts
createApp({ rateLimit: { limit: 300, windowMs: 60_000, store: redisStore, skip: (req) => req.path === "/healthz" } });
createApp({ rateLimit: false });                                    // no global limiter
```

Health routes are mounted by you *after* `createApp()`, so the global limiter applies to them; exempt them with `skip` if your
platform probes frequently.

### `morgan`

`"combined"` in production, `"dev"` otherwise. Pass any morgan format string, a custom format function, or `false`.
With `requestId` enabled, the `:id` token is available:

```ts
createApp({ requestId: true, morgan: ":id :remote-addr :method :url :status :response-time ms" });
createApp({ morgan: false });                                       // you log elsewhere
```

`combined` and `dev` log the full URL **including the query string**; keep secrets out of query strings
([Security](./06-security.md#error-responses-and-logging)).

### `sanitize`

Off by default because it changes input. `true` removes keys starting with `$` and `__proto__` from `body` and `query`; pass
[`SanitizeRequestOptions`](./06-security.md#request-sanitization) to tune it.

```ts
createApp({ sanitize: true });
createApp({ sanitize: { removeDotted: true, maxDepth: 10, onSanitize: (e) => metrics.inc("sanitized", { target: e.target }) } });
```

### `trustProxy`

Sets Express's `trust proxy`. **Not set by default**, so `X-Forwarded-*` headers are ignored.

| Value | Meaning |
|---|---|
| *(unset)* | Trust nothing. `req.ip` is the socket address. |
| `1`, `2`, ... | Trust that many hops from the app. |
| `"loopback"`, `"10.0.0.0/8"`, `["10.0.0.0/8", "172.16.0.0/12"]` | Trust these addresses/subnets. |
| `(ip, hopIndex) => boolean` | Custom trust function. |
| `true` | **Do not use.** Trusts every hop including the client-supplied header. |

Choosing the right value matters for rate limiting, `req.secure`, secure cookies and logs; see
[Security: trust proxy](./06-security.md#trust-proxy).

### `requestId`

`true` generates a UUID per request and **ignores** any incoming id. Pass an object for control:

| Option | Default | Meaning |
|---|---|---|
| `header` | `"X-Request-Id"` | Header used for both reading and the response |
| `trustIncoming` | `false` | Accept an inbound id if it passes `validate` |
| `generate` | `crypto.randomUUID` | Custom generator |
| `validate` | `/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/` | Validation for incoming ids |
| `setResponseHeader` | `true` | Echo the id in the response header |

Details: [Request IDs](./12-responses-and-utilities.md#request-ids).

### `isProduction`

Defaults to `process.env.NODE_ENV === "production"`. It controls the morgan format, session `secure` default and the
32-character secret check. It does **not** change the error handler: pass `isProduction` to `createErrorHandler` separately if
you override it there.

### `passport`

Registers your strategies and mounts `passport.initialize()` (+ `passport.session()` unless `session: false`) after sessions:

```ts
createApp({
  session: { secret, store },
  passport: { strategies: [localStrategy({ /* ... */ })], serializeUser, deserializeUser },
});
```

See [Authentication: Passport](./08-authentication.md#passport).

### `RequestIdOptions` and `SanitizeRequestOptions` at a glance

`RequestIdOptions`: `header`, `trustIncoming`, `generate`, `validate`, `setResponseHeader` (table above).
`SanitizeRequestOptions`: `targets` (`["body","query"]`), `removeDollarPrefixed` (`true`), `removeDotted` (`false`),
`maxDepth` (`32`), `onSanitize(event, request)`.

## Things that throw at startup

Misconfiguration fails fast, at `createApp()` or `create*()` time, rather than at the first request.

| Condition | Error |
|---|---|
| `cors: { credentials: true, origin: true \| "*" }` | `Unsafe CORS configuration: ...` |
| `session` without a non-empty secret | `session.secret is required. Load it from the environment; never hard-code it.` |
| Production session secret shorter than 32 characters (any element of an array) | `session.secret must be at least 32 characters in production.` |
| `session.cookie.sameSite: "none"` without `secure: true` | `session.cookie: sameSite "none" requires secure: true ...` |
| Upload limit that is `Infinity`, `0` or negative | `RangeError: upload limits.<name> must be a finite positive number ...` |
| `hashPassword` cost outside 10-31 | `RangeError: saltRounds must be an integer between 10 and 31.` |
| `loadEnv({ required })` with missing variables | `Missing required environment variable(s): A, B` (all of them) |

## Configuration profiles

### JSON API behind one proxy, bearer-token auth

```ts
const app = createApp({
  trustProxy: 1,
  requestId: true,
  cors: { origin: ["https://app.example.com"] },        // no credentials needed for Authorization headers
  rateLimit: { limit: 300, windowMs: 60_000, store: sharedStore },
});
```

### Browser app with cookie sessions

```ts
const app = createApp({
  trustProxy: 1,
  requestId: true,
  cookieParser: {},                                     // needed by CSRF
  cors: { origin: ["https://app.example.com"], credentials: true },
  session: { secret: [process.env.SESSION_SECRET!], store: sessionStore, name: "__Host-sid", rolling: true },
  rateLimit: { limit: 300, windowMs: 60_000, store: sharedStore },
});
// then: app.use(csrf.protect)  ->  see the CSRF guide
```

### Public, credential-free API

```ts
const app = createApp({
  cors: { origin: "*" },
  rateLimit: { limit: 60, windowMs: 60_000, store: sharedStore },
  bodyLimit: "10kb",
});
```

### Same app serves HTML and JSON

```ts
const app = createApp({
  helmet: { contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"] } } },
  session: { secret: process.env.SESSION_SECRET!, store: sessionStore },
  cookieParser: {},
});
```

### Tests and local development

```ts
const app = createApp({ morgan: false, rateLimit: false });          // quiet, no counters between tests
```

### Reading configuration from the environment

```ts
import { createApp, loadEnv } from "extruct";

loadEnv({ required: ["SESSION_SECRET"] });

const trustProxy = process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) : undefined;
const origins = (process.env.CORS_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean);

export const app = createApp({
  trustProxy,
  cors: origins.length ? { origin: origins, credentials: true } : undefined,
  session: { secret: process.env.SESSION_SECRET!, store: buildSessionStore() },
});
```

Passing `undefined` for an option is the same as leaving it out.

Next: [Validation](./05-validation.md).
