# 4. Configuration reference

All options of `createApp(options)`. "Native" means the option type is the one from the underlying package, so
that package's documentation applies in full.

| Option | Type | Default | Notes |
|---|---|---|---|
| `cors` | native `CorsOptions` \| `false` | **not mounted** (same-origin only) | `origin: true`/`"*"` together with `credentials: true` throws at startup. |
| `helmet` | native Helmet options \| `false` | API policy (below) | Passing your own object **replaces** the default, including the CSP. |
| `json` | native `OptionsJson` \| `false` | `{ limit: bodyLimit }` | Your `limit` wins over `bodyLimit`. |
| `urlencoded` | native `OptionsUrlencoded` \| `false` | `{ extended: true, limit: bodyLimit }` | |
| `bodyLimit` | `string \| number` | `"100kb"` | Shorthand applied to both parsers. Oversized bodies answer `413`. |
| `cookieParser` | `{ secret?, options? }` \| `false` | not mounted | |
| `session` | native `SessionOptions` \| `false` | not mounted | Hardened, see [Security](./05-security.md#cookies-and-sessions). `secret` is mandatory. |
| `hpp` | native `hpp` options \| `false` | enabled | |
| `compression` | native options \| `false` | enabled | |
| `rateLimit` | `RateLimiterOptions` \| `false` | `{ limit: 100, windowMs: 15 min }`, in-memory | See [Rate limiting](./08-rate-limiting.md). |
| `morgan` | format \| `false` | `"combined"` in production, `"dev"` otherwise | |
| `sanitize` | `boolean \| SanitizeRequestOptions` | **off** | `true` = remove `$`-prefixed keys and `__proto__` from `body` and `query`. |
| `trustProxy` | Express `trust proxy` value | **not set** (Express default `false`) | Never `true`; see [Security](./05-security.md#trust-proxy). |
| `requestId` | `boolean \| RequestIdOptions` | off | `true` = generate ids, never trust incoming ones. |
| `isProduction` | `boolean` | `NODE_ENV === "production"` | Affects session cookie defaults, morgan format and secret-length check. |
| `passport` | `ConfigurePassportOptions` | not mounted | |

Default Helmet policy: every Helmet default plus
`Content-Security-Policy: default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`.

## `RequestIdOptions`

`header` (`"X-Request-Id"`), `trustIncoming` (`false`), `generate` (`crypto.randomUUID`), `validate`
(`/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/`), `setResponseHeader` (`true`).

## `SanitizeRequestOptions`

`targets` (`["body","query"]`), `removeDollarPrefixed` (`true`), `removeDotted` (`false`), `maxDepth` (`32`),
`onSanitize(event, request)`.

## Environment

`loadEnv({ required: [...] })` wraps `dotenv`; see the [API reference](./13-api-reference.md#loadenv).

Next: [Security](./05-security.md).
