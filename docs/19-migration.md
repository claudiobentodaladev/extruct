# 19. Migrating from 0.1 to 0.2

`0.2.0` hardened several defaults on purpose. Most applications need a small configuration change, plus (if you used them) the
removals listed at the end. This page is derived from the [changelog](../CHANGELOG.md); where the old value is not recorded there,
it is not stated here.

## Behaviour changes

| Area | 0.2 behaviour | If you relied on the old behaviour |
|---|---|---|
| **CORS** | Not enabled by default; reflect-all origin with credentials throws at startup | Add an explicit allowlist: `cors: { origin: [...], credentials: true }`. The old "reflect everything with credentials" setup cannot be recreated by option, on purpose. |
| **Trust proxy** | Not set by default (previously `1`) | Set `trustProxy` to your hop count (`1` for one proxy) |
| **Helmet** | API-oriented CSP by default; `Cross-Origin-Resource-Policy` is Helmet's `same-origin` (previously relaxed) | If you serve HTML set your own CSP; if other origins must load your assets: `helmet: { crossOriginResourcePolicy: { policy: "cross-origin" } }` |
| **Request sanitization** | Opt-in and explicit; does not remove dotted keys unless asked; works on Express 5; never logs keys | `createApp({ sanitize: true })` or `createSanitizeRequest({ removeDotted: true })`. `sanitizeRequest` is deprecated |
| **Body limit** | Defaults to 100 kB | Set `bodyLimit` explicitly if you need more |
| **Sessions** | Secret required; secure cookie defaults; warning for the in-memory store in production | Provide `secret` and a production `store` |
| **JWT** | HS256 only for symmetric secrets by default | Pass `verifyOptions.algorithms` for anything else |
| **Passwords** | bcrypt cost 12, floor 10, inputs over 72 bytes rejected instead of truncated | Existing cost-10 hashes still verify; validate password length (max 72 bytes) before hashing |
| **OAuth** | `state` enabled by default (needs `express-session`) | Mount sessions, or `state: false` if you have your own handling |
| **Errors** | Stack traces never exposed with an unset `NODE_ENV`; non-operational messages never reach clients; query strings not logged or echoed | `exposeStack: true` / `NODE_ENV=development` for stacks |
| **Rate limiter order** | Runs before body parsing and session lookup | Nothing to do; limiters keyed on the body/user must be mounted on your routes |
| **`createRouter()` / `createApp()`** | No longer wrap mounted routers/sub-apps; handler arrays supported | Create routers with `createRouter()` so they get async handling on Express 4 |
| **Version check** | No longer depends on `require("express/package.json")` | Nothing to do |
| **`SessionData.user`** | No longer declared by the library | Declare it yourself ([typing your user](./08-authentication.md#typing-your-user-once)) |
| **Declarations** | The declaration build works; `express-validator` deep imports removed from declarations | Nothing to do |

The response shape of errors is unchanged: `{ success: false, message, errors? }`. `code` and `requestId` are opt-in.

## New in 0.2

Distributed rate limiting (`express-rate-limit` 8, custom stores, presets, `userKeyGenerator`, `onStoreError`); Express 5 support;
`AppError.code`/`cause`, `defineErrorConverter`, RFC 9457 output, `http-errors` conversion, `includeCode`, `includeRequestId`;
`requestId()`, `createHealthRouter()`, `getSafeRedirect()`, `regenerateSession()`, `getUser`/`requireUser`/`isAuthenticated`;
optional entry points `extruct/csrf` and `extruct/upload`; generic `jwtAuth`, `sessionAuth`, `authorize`; type-level tests; dual
ESM/CJS declarations; this documentation set and the runnable example.

## Removed (unreleased)

The OpenAPI document builder (`extruct/openapi`) and the interactive API docs router (`extruct/docs`), along with their
documentation and tests. If you used them, keep your OpenAPI generation in a dedicated tool; Extruct's validation chains and
error catalogue remain available to describe your API manually.

## Upgrade checklist

1. Install the new version and run your tests on the Express major you use.
2. Add `trustProxy` for your deployment ([guide](./06-security.md#trust-proxy)).
3. Add an explicit `cors` allowlist if browsers on other origins call you.
4. Give sessions a secret (32+ characters in production) and a real store; add [CSRF](./07-csrf.md) if you use cookies.
5. Set a shared store for rate limiting if you run several instances ([guide](./10-rate-limiting.md)).
6. Review Helmet/CSP if the app serves HTML.
7. Replace `sanitizeRequest` with `createSanitizeRequest(...)` or `sanitize: ...`.
8. Declare your `Express.User` / `SessionData` types.
9. Replace `express.Router()` with `createRouter()` where you rely on async handlers on Express 4.
10. Add `includeCode: true` if clients should switch on error codes.

Next: [API reference](./20-api-reference.md).
