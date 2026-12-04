# Changelog

## Unreleased

### Removed
- The OpenAPI document builder (`extruct/openapi`), the interactive API docs router (`extruct/docs`), their documentation and tests, and the `@apidevtools/swagger-parser` dev dependency.

## 0.2.0

### Security (breaking defaults)
- CORS is no longer enabled by default; reflecting every origin with credentials throws at startup.
- `trust proxy` is no longer `1` by default.
- Helmet: API-oriented CSP by default, `Cross-Origin-Resource-Policy` back to Helmet's `same-origin`.
- Request sanitization is opt-in, explicit and configurable; it no longer removes dotted keys unless asked, works on Express 5, and never logs keys.
- Body limit defaults to 100 kB.
- Sessions: required secret, secure cookie defaults, in-memory-store warning in production.
- JWT: HS256 only for symmetric secrets by default.
- Passwords: bcrypt cost 12, cost floor 10, inputs over 72 bytes rejected instead of truncated.
- OAuth strategies enable `state` by default.
- Errors: stack traces are never exposed with an unset `NODE_ENV`; non-operational error messages never reach clients; query strings are not logged or echoed.

### Added
- Distributed rate limiting (`express-rate-limit` 8, custom stores), presets, `userKeyGenerator`, `onStoreError`.
- Express 5 support (verified by running the suite against both majors).
- `AppError.code`/`cause`, `defineErrorConverter`, RFC 9457 output, `http-errors` conversion, `includeCode`, `includeRequestId`.
- `requestId()`, `createHealthRouter()`, `getSafeRedirect()`, `regenerateSession()`, `getUser`/`requireUser`/`isAuthenticated`.
- Optional entry points: `/csrf`, `/upload`.
- Generic `jwtAuth`, `sessionAuth`, `authorize`; type-level tests; dual ESM/CJS declarations for all entry points.
- Full documentation set in `docs/`, examples in `examples/`.

### Changed / fixed
- Rate limiter runs before body parsing and session lookup.
- Declaration build works (a `tsconfig.json` is now included) and declarations no longer import deep `express-validator` paths.
- `createRouter()`/`createApp()` no longer wrap mounted routers/sub-apps and now handle handler arrays.
- The Express version check no longer relies on `require("express/package.json")`, which silently did nothing in native ESM.
- `SessionData.user` is no longer declared by the library.
